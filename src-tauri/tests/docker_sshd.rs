//! Integração contra servidores SSH em Docker (`mise run test:docker`).
//! `sshr-jump` é publicado em 127.0.0.1; `sshr-target` só é alcançável através do salto.
//! Os testes só rodam `echo`/`exit` dentro dos contêineres descartáveis.

use ssh_remote_lib::ssh::session::{open_shell, probe, Auth, Input, Output, SshError, Target};
use tokio::sync::mpsc;

fn env(k: &str) -> String {
    std::env::var(k).unwrap_or_else(|_| panic!("{k} não definida (use `mise run test:docker`)"))
}

fn jump(auth: Auth, known: bool) -> Target {
    Target {
        host: "127.0.0.1".into(),
        port: env("SSHR_JUMP_PORT").parse().unwrap(),
        user: "tester".into(),
        auth,
        known_fingerprint: known.then(|| env("SSHR_JUMP_FP")),
        via: vec![],
        keepalive: Default::default(),
        forwards: vec![],
    }
}

fn target(auth: Auth, via: Vec<Target>) -> Target {
    Target {
        host: "sshr-target".into(), // nome resolvido na rede Docker, pelo lado do salto
        port: 22,
        user: "tester".into(),
        auth,
        known_fingerprint: Some(env("SSHR_TARGET_FP")),
        via,
        keepalive: Default::default(),
        forwards: vec![],
    }
}

fn password() -> Auth {
    Auth::Password("tester-pass".into())
}

fn key() -> Auth {
    Auth::Key {
        path: env("SSHR_DOCKER_KEY"),
        passphrase: None,
    }
}

async fn run_echo(t: Target, marker: &str) -> String {
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(t, 80, 24, otx).await.unwrap();
    tx.send(Input::Data(
        format!("echo {marker}-$((6*7)); hostname; exit\n").into_bytes(),
    ))
    .unwrap();
    let mut all = Vec::new();
    while let Some(o) = orx.recv().await {
        match o {
            Output::Data(d) => all.extend(d),
            Output::Closed(_) => break,
            Output::Forwards(_) => {}
        }
    }
    String::from_utf8_lossy(&all).into_owned()
}

#[tokio::test]
#[ignore]
async fn password_auth_and_host_key_policy() {
    let port = env("SSHR_JUMP_PORT").parse().unwrap();
    assert_eq!(
        probe(&jump(password(), false)).await,
        Err(SshError::HostKeyUnknown {
            host: "127.0.0.1".into(),
            port,
            fingerprint: env("SSHR_JUMP_FP")
        })
    );
    assert_eq!(probe(&jump(password(), true)).await, Ok(()));
    assert_eq!(
        probe(&jump(Auth::Password("errada".into()), true)).await,
        Err(SshError::AuthFailed)
    );
}

#[tokio::test]
#[ignore]
async fn key_auth() {
    assert_eq!(probe(&jump(key(), true)).await, Ok(()));
}

#[tokio::test]
#[ignore]
async fn target_is_unreachable_directly_but_reachable_via_jump() {
    // Sem salto: o nome não resolve no host (o alvo só existe na rede Docker).
    assert!(matches!(
        probe(&target(password(), vec![])).await,
        Err(SshError::Other(_))
    ));
    // Com salto: autentica no salto e depois no alvo.
    assert_eq!(
        probe(&target(password(), vec![jump(password(), true)])).await,
        Ok(())
    );
    // Mistura de métodos: chave no salto, senha no alvo.
    assert_eq!(
        probe(&target(password(), vec![jump(key(), true)])).await,
        Ok(())
    );
}

#[tokio::test]
#[ignore]
async fn shell_on_target_through_jump() {
    let out = run_echo(target(password(), vec![jump(password(), true)]), "alvo").await;
    assert!(out.contains("alvo-42"), "saída: {out}");
    // `hostname` no contêiner é o id curto, diferente do salto: prova que caímos no alvo.
    let target_name = {
        let o = std::process::Command::new("docker")
            .args(["exec", "sshr-target", "hostname"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&o.stdout).trim().to_string()
    };
    assert!(
        out.contains(&target_name),
        "esperava {target_name} em: {out}"
    );
}

#[tokio::test]
#[ignore]
async fn target_host_key_is_checked_separately_from_jump() {
    let mut t = target(password(), vec![jump(password(), true)]);
    t.known_fingerprint = Some(env("SSHR_JUMP_FP")); // fingerprint trocado: do salto, não do alvo
    assert!(
        matches!(probe(&t).await, Err(SshError::HostKeyChanged { host, .. }) if host == "sshr-target")
    );
    t.known_fingerprint = None;
    assert!(
        matches!(probe(&t).await, Err(SshError::HostKeyUnknown { host, .. }) if host == "sshr-target")
    );
}
