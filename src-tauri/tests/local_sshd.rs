//! Integração contra um sshd LOCAL descartável (nunca contra hosts reais).
//! Rode com `mise run test:ssh` (sobe o sshd e define SSHR_TEST_KEY/FP/PORT).

use ssh_remote_lib::ssh::session::{open_shell, probe, Auth, Input, Output, SshError, Target};
use tokio::sync::mpsc;

fn port() -> u16 {
    std::env::var("SSHR_TEST_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(2222)
}

fn fp() -> String {
    std::env::var("SSHR_TEST_FP").unwrap()
}

fn target(fp: Option<String>) -> Target {
    with_auth(
        fp,
        Auth::Key {
            path: std::env::var("SSHR_TEST_KEY").unwrap(),
            passphrase: None,
        },
    )
}

fn with_auth(fp: Option<String>, auth: Auth) -> Target {
    Target {
        host: "127.0.0.1".into(),
        port: port(),
        user: std::env::var("USER").unwrap_or_else(|_| "agent".into()),
        auth,
        known_fingerprint: fp,
        via: vec![],
        keepalive: Default::default(),
    }
}

#[tokio::test]
#[ignore]
async fn host_key_policy_and_auth_only_probe() {
    let fp = std::env::var("SSHR_TEST_FP").unwrap();
    // 1) desconhecido: aborta antes de autenticar e informa o fingerprint
    assert_eq!(
        probe(&target(None)).await,
        Err(SshError::HostKeyUnknown {
            host: "127.0.0.1".into(),
            port: port(),
            fingerprint: fp.clone()
        })
    );
    // 2) alterado
    let bad = "SHA256:AAAA".to_string();
    assert!(matches!(
        probe(&target(Some(bad))).await,
        Err(SshError::HostKeyChanged { .. })
    ));
    // 3) confiado: autentica e desconecta
    assert_eq!(probe(&target(Some(fp))).await, Ok(()));
}

#[tokio::test]
#[ignore]
async fn interactive_shell_roundtrip() {
    let fp = std::env::var("SSHR_TEST_FP").unwrap();
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(target(Some(fp)), 80, 24, otx).await.unwrap();
    tx.send(Input::Data(b"echo ola-$((40+2))\nexit\n".to_vec()))
        .unwrap();
    let mut all = Vec::new();
    while let Some(o) = orx.recv().await {
        match o {
            Output::Data(d) => all.extend(d),
            Output::Closed(_) => break,
        }
    }
    assert!(String::from_utf8_lossy(&all).contains("ola-42"));
}

#[tokio::test]
#[ignore]
async fn encrypted_key_requires_passphrase() {
    let path = std::env::var("SSHR_TEST_KEY_ENC").unwrap();
    let t = |pass: Option<&str>| {
        with_auth(
            Some(fp()),
            Auth::Key {
                path: path.clone(),
                passphrase: pass.map(String::from),
            },
        )
    };
    assert_eq!(
        probe(&t(None)).await,
        Err(SshError::PassphraseRequired { path: path.clone() })
    );
    assert!(matches!(
        probe(&t(Some("errada"))).await,
        Err(SshError::Other(_))
    ));
    assert_eq!(probe(&t(Some("pw-test"))).await, Ok(()));
}

#[tokio::test]
#[ignore]
async fn agent_auth() {
    assert_eq!(probe(&with_auth(Some(fp()), Auth::Agent)).await, Ok(()));
}

#[tokio::test]
#[ignore]
async fn jump_host_chain_verifies_each_hop() {
    // O sshd local atua como salto e como destino (127.0.0.1 -> 127.0.0.1).
    let hop = target(Some(fp()));
    let mut dest = target(Some(fp()));
    dest.via = vec![hop.clone()];
    assert_eq!(probe(&dest).await, Ok(()));

    // Salto com host key desconhecida: aborta no salto, nomeando-o.
    let mut unknown_hop = hop.clone();
    unknown_hop.known_fingerprint = None;
    dest.via = vec![unknown_hop];
    assert!(matches!(
        probe(&dest).await,
        Err(SshError::HostKeyUnknown { .. })
    ));

    // Shell interativo através do salto.
    dest.via = vec![hop];
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(dest, 80, 24, otx).await.unwrap();
    tx.send(Input::Data(b"echo salto-$((6*7))\nexit\n".to_vec()))
        .unwrap();
    let mut all = Vec::new();
    while let Some(o) = orx.recv().await {
        match o {
            Output::Data(d) => all.extend(d),
            Output::Closed(_) => break,
        }
    }
    assert!(String::from_utf8_lossy(&all).contains("salto-42"));
}
