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

#[tokio::test]
#[ignore]
async fn sftp_lists_transfers_renames_and_removes() {
    use ssh_remote_lib::ssh::sftp::{join, Kind, Sftp};
    use std::sync::atomic::AtomicBool;

    let sftp = Sftp::open(&target(Some(fp()))).await.unwrap();
    let local = std::env::temp_dir().join(format!("sshr-sftp-{}", std::process::id()));
    std::fs::create_dir_all(&local).unwrap();
    let base = join(
        &sftp.home().await.unwrap(),
        &format!(".sshr-sftp-test-{}", std::process::id()),
    );
    let no_cancel = AtomicBool::new(false);
    let noop = |_: u64, _: u64| {};

    sftp.mkdir(&base).await.unwrap();
    // envio: 300 KB (vários pedaços) com progresso crescente
    let data: Vec<u8> = (0..300_000u32).map(|i| (i % 251) as u8).collect();
    std::fs::write(local.join("a.bin"), &data).unwrap();
    let seen = std::sync::Mutex::new(Vec::new());
    let remote = join(&base, "a.bin");
    let n = sftp
        .upload(&local.join("a.bin"), &remote, false, &no_cancel, &|d, t| {
            seen.lock().unwrap().push((d, t))
        })
        .await
        .unwrap();
    assert_eq!(n, 300_000);
    let seen = seen.into_inner().unwrap();
    assert!(
        seen.len() > 1
            && seen.windows(2).all(|w| w[0].0 < w[1].0)
            && seen.last() == Some(&(300_000, 300_000))
    );
    // não sobrescreve sem pedir
    assert!(sftp
        .upload(&local.join("a.bin"), &remote, false, &no_cancel, &noop)
        .await
        .is_err());
    sftp.upload(&local.join("a.bin"), &remote, true, &no_cancel, &noop)
        .await
        .unwrap();

    // pasta + listagem (pastas primeiro, ordem alfabética, tamanho certo)
    sftp.mkdir(&join(&base, "zeta")).await.unwrap();
    sftp.mkdir(&join(&base, "Alfa")).await.unwrap();
    let list = sftp.list(&base).await.unwrap();
    let names: Vec<_> = list.iter().map(|e| (e.name.as_str(), e.kind)).collect();
    assert_eq!(
        names,
        [
            ("Alfa", Kind::Dir),
            ("zeta", Kind::Dir),
            ("a.bin", Kind::File)
        ]
    );
    assert_eq!(list[2].size, 300_000);
    assert!(list[2].modified.is_some());

    // download íntegro; sem sobrescrever o que já existe; cancelar não deixa arquivo pela metade
    let back = local.join("back.bin");
    sftp.download(&remote, &back, false, &no_cancel, &noop)
        .await
        .unwrap();
    assert_eq!(std::fs::read(&back).unwrap(), data);
    assert!(sftp
        .download(&remote, &back, false, &no_cancel, &noop)
        .await
        .is_err());
    let cancelled = local.join("cancelled.bin");
    let yes = AtomicBool::new(true);
    assert!(sftp
        .download(&remote, &cancelled, false, &yes, &noop)
        .await
        .is_err());
    assert!(!cancelled.exists());

    // renomear: recusa destino existente; funciona com destino livre
    assert!(sftp.rename(&remote, &join(&base, "zeta")).await.is_err());
    sftp.rename(&remote, &join(&base, "b.bin")).await.unwrap();
    assert!(sftp
        .list(&base)
        .await
        .unwrap()
        .iter()
        .any(|e| e.name == "b.bin"));

    // pasta com conteúdo: sem recursivo falha; com recursivo some tudo
    sftp.upload(
        &local.join("a.bin"),
        &join(&join(&base, "zeta"), "x.bin"),
        false,
        &no_cancel,
        &noop,
    )
    .await
    .unwrap();
    assert!(sftp.remove(&join(&base, "zeta"), false).await.is_err());
    sftp.remove(&join(&base, "zeta"), true).await.unwrap();
    sftp.remove(&join(&base, "b.bin"), false).await.unwrap();
    sftp.remove(&join(&base, "Alfa"), false).await.unwrap();
    sftp.remove(&base, false).await.unwrap();
    assert!(sftp.resolve(&base).await.is_err() || sftp.list(&base).await.is_err());
    sftp.close().await;
    let _ = std::fs::remove_dir_all(&local);
}
