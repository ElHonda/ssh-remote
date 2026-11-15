//! Autenticação pelo agente SSH contra um **agente de verdade em processo** (russh::keys::agent) e um
//! servidor SSH em processo. Protege o laço de identidades, que agora é compartilhado entre o socket
//! Unix e os transportes do Windows (named pipe e Pageant).
#![cfg(unix)]

use russh::keys::agent::client::AgentClient;
use russh::keys::agent::server::{self as agent_server, Agent};
use russh::keys::{ssh_key, HashAlg, PrivateKey};
use russh::server::{self, Auth as SAuth, VerifiedPublicKey};
use ssh_remote_lib::ssh::session::{probe, Auth, Keepalive, SshError, Target};
use std::sync::Arc;
use std::time::Duration;

#[derive(Clone)]
struct OpenAgent;
impl Agent for OpenAgent {}

fn new_key() -> PrivateKey {
    PrivateKey::random(&mut rand::rng(), ssh_key::Algorithm::Ed25519).unwrap()
}

/// Agente numa socket Unix temporária; devolve o caminho.
async fn start_agent(keys: &[PrivateKey]) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("agent-test-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("agent.sock");
    let listener = tokio::net::UnixListener::bind(&path).unwrap();
    tokio::spawn(agent_server::serve(
        tokio_stream::wrappers::UnixListenerStream::new(listener),
        OpenAgent,
    ));
    let mut client = AgentClient::connect_uds(&path).await.unwrap();
    for k in keys {
        client.add_identity(k, &[]).await.unwrap();
    }
    path
}

/// Servidor SSH que só aceita a chave pública `allowed`.
struct OnlyThisKey {
    allowed: ssh_key::PublicKey,
}

impl server::Handler for OnlyThisKey {
    type Error = russh::Error;

    async fn auth_publickey(
        &mut self,
        _user: &str,
        key: VerifiedPublicKey<'_>,
    ) -> Result<SAuth, Self::Error> {
        Ok(if key.public_key.key_data() == self.allowed.key_data() {
            SAuth::Accept
        } else {
            SAuth::reject()
        })
    }
}

async fn start_server(allowed: &PrivateKey) -> (u16, String) {
    let host_key = new_key();
    let fingerprint = host_key
        .public_key()
        .fingerprint(HashAlg::Sha256)
        .to_string();
    let config = Arc::new(server::Config {
        inactivity_timeout: None,
        auth_rejection_time: Duration::from_millis(1),
        auth_rejection_time_initial: Some(Duration::from_millis(1)),
        keys: vec![host_key],
        ..Default::default()
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let allowed = allowed.public_key().clone();
    tokio::spawn(async move {
        loop {
            let Ok((socket, _)) = listener.accept().await else {
                break;
            };
            let (config, allowed) = (config.clone(), allowed.clone());
            tokio::spawn(async move {
                if let Ok(running) =
                    server::run_stream(config, socket, OnlyThisKey { allowed }).await
                {
                    let _ = running.await;
                }
            });
        }
    });
    (port, fingerprint)
}

fn target(port: u16, fingerprint: String) -> Target {
    Target {
        host: "127.0.0.1".into(),
        port,
        user: "alice".into(),
        auth: Auth::Agent,
        known_fingerprint: Some(fingerprint),
        via: vec![],
        keepalive: Keepalive::default(),
        forwards: vec![],
    }
}

/// `SSH_AUTH_SOCK` é global ao processo: os cenários rodam em sequência, num teste só.
#[tokio::test]
async fn agent_authentication_scenarios() {
    // 1. O agente tem a chave que o servidor aceita: autentica.
    let mine = new_key();
    let (port, fp) = start_server(&mine).await;
    let sock = start_agent(&[new_key(), mine.clone()]).await; // a certa é a segunda: o laço tenta as duas
    std::env::set_var("SSH_AUTH_SOCK", &sock);
    assert_eq!(
        probe(&target(port, fp.clone())).await,
        Ok(()),
        "tenta cada chave até uma servir"
    );

    // 2. O agente só tem chaves que o servidor não conhece: autenticação recusada.
    let sock = start_agent(&[new_key()]).await;
    std::env::set_var("SSH_AUTH_SOCK", &sock);
    assert_eq!(
        probe(&target(port, fp.clone())).await,
        Err(SshError::AuthFailed)
    );

    // 3. Agente sem chaves carregadas: mensagem clara.
    let sock = start_agent(&[]).await;
    std::env::set_var("SSH_AUTH_SOCK", &sock);
    let r = probe(&target(port, fp.clone())).await;
    assert!(
        matches!(&r, Err(SshError::Other(m)) if m.contains("não tem chaves")),
        "{r:?}"
    );

    // 4. Sem agente (SSH_AUTH_SOCK ausente ou apontando para o nada): "indisponível".
    std::env::remove_var("SSH_AUTH_SOCK");
    let r = probe(&target(port, fp.clone())).await;
    assert!(
        matches!(&r, Err(SshError::Other(m)) if m.contains("indisponível")),
        "{r:?}"
    );
    std::env::set_var("SSH_AUTH_SOCK", "/tmp/nao-existe/agent.sock");
    let r = probe(&target(port, fp)).await;
    assert!(
        matches!(&r, Err(SshError::Other(m)) if m.contains("indisponível")),
        "{r:?}"
    );
}
