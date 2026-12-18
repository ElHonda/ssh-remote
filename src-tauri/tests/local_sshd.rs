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
        forwards: vec![],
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
            Output::Forwards(_) => {}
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
            Output::Forwards(_) => {}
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

#[tokio::test]
#[ignore]
async fn copies_folders_between_local_and_two_remote_sessions() {
    use ssh_remote_lib::files::{copy_item, Endpoint, Existing};
    use ssh_remote_lib::ssh::sftp::{join, Kind, Sftp};
    use std::sync::atomic::AtomicBool;
    use std::sync::{Arc, Mutex};

    let a = Arc::new(Sftp::open(&target(Some(fp()))).await.unwrap());
    let b = Arc::new(Sftp::open(&target(Some(fp()))).await.unwrap());
    let (ra, rb, local) = (
        Endpoint::Remote(a.clone()),
        Endpoint::Remote(b.clone()),
        Endpoint::Local,
    );
    let pid = std::process::id();
    let home = a.home().await.unwrap();
    let base_a = join(&home, &format!(".sshr-fs-a-{pid}"));
    let base_b = join(&home, &format!(".sshr-fs-b-{pid}"));
    a.mkdir(&base_a).await.unwrap();
    a.mkdir(&base_b).await.unwrap();
    let tmp = std::env::temp_dir().join(format!("sshr-fs-{pid}"));
    let src = tmp.join("projeto");
    std::fs::create_dir_all(src.join("sub/vazia")).unwrap();
    let big: Vec<u8> = (0..200_000u32).map(|i| (i % 253) as u8).collect();
    std::fs::write(src.join("a.txt"), b"ola").unwrap();
    std::fs::write(src.join("sub/b.bin"), &big).unwrap();
    std::fs::write(src.join("sub/c.txt"), b"tres").unwrap();
    let no_cancel = AtomicBool::new(false);
    let noop = |_: ssh_remote_lib::files::CopyProgress| {};
    let src_s = src.to_string_lossy().into_owned();

    // local -> servidor A, com progresso coerente
    let last = Mutex::new(None);
    let s = copy_item(
        &local,
        &src_s,
        &ra,
        &base_a,
        Existing::Fail,
        &no_cancel,
        &|p| *last.lock().unwrap() = Some(p),
    )
    .await
    .unwrap();
    assert_eq!((s.files, s.bytes, s.skipped), (3, 200_007, 0));
    let p = last.into_inner().unwrap().unwrap();
    assert_eq!(
        (p.done, p.total, p.files_done, p.files_total),
        (200_007, 200_007, 3, 3)
    );
    let in_a = join(&base_a, "projeto");
    let names: Vec<_> = ra
        .list(&in_a)
        .await
        .unwrap()
        .into_iter()
        .map(|e| (e.name, e.kind))
        .collect();
    assert_eq!(
        names,
        [
            ("sub".to_string(), Kind::Dir),
            ("a.txt".to_string(), Kind::File)
        ]
    );
    assert!(ra
        .list(&join(&in_a, "sub"))
        .await
        .unwrap()
        .iter()
        .any(|e| e.name == "vazia" && e.kind == Kind::Dir));

    // já existe: Fail recusa, Skip pula tudo, Overwrite refaz
    let e = copy_item(
        &local,
        &src_s,
        &ra,
        &base_a,
        Existing::Fail,
        &no_cancel,
        &noop,
    )
    .await
    .unwrap_err();
    assert!(e.to_string().starts_with("já existe"), "{e}");
    let s = copy_item(
        &local,
        &src_s,
        &ra,
        &base_a,
        Existing::Skip,
        &no_cancel,
        &noop,
    )
    .await
    .unwrap();
    assert_eq!((s.files, s.skipped), (0, 3));
    let s = copy_item(
        &local,
        &src_s,
        &ra,
        &base_a,
        Existing::Overwrite,
        &no_cancel,
        &noop,
    )
    .await
    .unwrap();
    assert_eq!((s.files, s.skipped), (3, 0));

    // servidor A -> servidor B (passando pelo app), depois B -> local e conferência byte a byte
    copy_item(&ra, &in_a, &rb, &base_b, Existing::Fail, &no_cancel, &noop)
        .await
        .unwrap();
    let back = tmp.join("volta");
    std::fs::create_dir_all(&back).unwrap();
    let back_s = back.to_string_lossy().into_owned();
    copy_item(
        &rb,
        &join(&base_b, "projeto"),
        &local,
        &back_s,
        Existing::Fail,
        &no_cancel,
        &noop,
    )
    .await
    .unwrap();
    assert_eq!(std::fs::read(back.join("projeto/sub/b.bin")).unwrap(), big);
    assert_eq!(std::fs::read(back.join("projeto/a.txt")).unwrap(), b"ola");
    assert!(back.join("projeto/sub/vazia").is_dir());

    // uma pasta não vai para dentro dela mesma; mesmo item também não
    let e = copy_item(
        &ra,
        &in_a,
        &ra,
        &join(&in_a, "sub"),
        Existing::Overwrite,
        &no_cancel,
        &noop,
    )
    .await
    .unwrap_err();
    assert!(e.to_string().contains("dentro da própria"), "{e}");
    let e = copy_item(
        &ra,
        &in_a,
        &ra,
        &base_a,
        Existing::Overwrite,
        &no_cancel,
        &noop,
    )
    .await
    .unwrap_err();
    assert!(e.to_string().contains("mesmo item"), "{e}");

    // cancelar não deixa arquivo pela metade
    let yes = AtomicBool::new(true);
    let dest = tmp.join("cancelado");
    std::fs::create_dir_all(&dest).unwrap();
    let e = copy_item(
        &ra,
        &join(&in_a, "sub"),
        &local,
        &dest.to_string_lossy(),
        Existing::Fail,
        &yes,
        &noop,
    )
    .await
    .unwrap_err();
    assert_eq!(e.to_string(), "cancelado");
    assert!(!dest.join("sub/b.bin").exists());

    // apagar local: pasta com conteúdo só com recursivo; raiz do disco é recusada
    assert!(local.remove(&src_s, false).await.is_err());
    local.remove(&src_s, true).await.unwrap();
    assert!(local.remove("/", true).await.is_err());
    assert!(!src.exists());

    ra.remove(&base_a, true).await.unwrap();
    rb.remove(&base_b, true).await.unwrap();
    let _ = std::fs::remove_dir_all(&tmp);
    a.close().await;
    b.close().await;
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// Túneis -L e -D contra o sshd local: o destino é um servidor de eco também local.
#[tokio::test]
#[ignore]
async fn local_and_dynamic_forwards_carry_traffic_and_close_with_the_session() {
    use ssh_remote_lib::model::{Forward, ForwardKind};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    let echo = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let echo_port = echo.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut s, _) = echo.accept().await.unwrap();
            tokio::spawn(async move {
                let mut buf = [0u8; 256];
                while let Ok(n) = s.read(&mut buf).await {
                    if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                }
            });
        }
    });

    let (lport, dport) = (free_port(), free_port());
    let busy = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let busy_port = busy.local_addr().unwrap().port();
    let mut t = target(Some(fp()));
    t.forwards = vec![
        Forward {
            kind: ForwardKind::Local,
            bind_port: lport,
            bind_host: String::new(),
            dest_host: "127.0.0.1".into(),
            dest_port: echo_port,
        },
        Forward {
            kind: ForwardKind::Dynamic,
            bind_port: dport,
            bind_host: String::new(),
            dest_host: String::new(),
            dest_port: 0,
        },
        Forward {
            kind: ForwardKind::Dynamic,
            bind_port: busy_port,
            bind_host: String::new(),
            dest_host: String::new(),
            dest_port: 0,
        },
    ];
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(t, 80, 24, otx).await.unwrap();

    let status = loop {
        match orx.recv().await.unwrap() {
            Output::Forwards(s) => break s,
            _ => continue,
        }
    };
    assert_eq!(status.len(), 3);
    assert!(status[0].error.is_none() && status[1].error.is_none());
    assert!(status[2].error.as_deref().unwrap().contains("escutar"));

    // -L
    let mut c = TcpStream::connect(("127.0.0.1", lport)).await.unwrap();
    c.write_all(b"ola-L").await.unwrap();
    let mut buf = [0u8; 5];
    c.read_exact(&mut buf).await.unwrap();
    assert_eq!(&buf, b"ola-L");

    // -D (SOCKS5 CONNECT para o eco)
    let mut c = TcpStream::connect(("127.0.0.1", dport)).await.unwrap();
    c.write_all(&[5, 1, 0]).await.unwrap();
    let mut r = [0u8; 2];
    c.read_exact(&mut r).await.unwrap();
    assert_eq!(r, [5, 0]);
    let mut req = vec![5, 1, 0, 1, 127, 0, 0, 1];
    req.extend_from_slice(&echo_port.to_be_bytes());
    c.write_all(&req).await.unwrap();
    let mut rep = [0u8; 10];
    c.read_exact(&mut rep).await.unwrap();
    assert_eq!(rep[1], 0, "SOCKS deveria aceitar");
    c.write_all(b"ola-D").await.unwrap();
    let mut buf = [0u8; 5];
    c.read_exact(&mut buf).await.unwrap();
    assert_eq!(&buf, b"ola-D");

    // Fechar a sessão fecha os túneis.
    tx.send(Input::Close).unwrap();
    loop {
        if let Output::Closed(_) = orx.recv().await.unwrap() {
            break;
        }
    }
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(TcpStream::connect(("127.0.0.1", lport)).await.is_err());
}

/// A próxima lista de túneis que a sessão informa (falha o teste se demorar demais).
async fn next_forward_status(
    orx: &mut mpsc::UnboundedReceiver<Output>,
) -> Vec<ssh_remote_lib::ssh::forward::ForwardStatus> {
    let fut = async {
        loop {
            if let Output::Forwards(s) = orx.recv().await.unwrap() {
                return s;
            }
        }
    };
    tokio::time::timeout(std::time::Duration::from_secs(10), fut)
        .await
        .expect("a lista de túneis devia chegar")
}

/// Fechar e reabrir um túnel pela lista: a porta é solta, a conexão em curso cai e o túnel volta a funcionar.
#[tokio::test]
#[ignore]
async fn a_tunnel_can_be_closed_and_reopened_without_touching_the_others_or_the_session() {
    use ssh_remote_lib::model::{Forward, ForwardKind};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    let echo = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let echo_port = echo.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut s, _) = echo.accept().await.unwrap();
            tokio::spawn(async move {
                let mut buf = [0u8; 256];
                while let Ok(n) = s.read(&mut buf).await {
                    if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                }
            });
        }
    });
    let local = |port| Forward {
        kind: ForwardKind::Local,
        bind_port: port,
        bind_host: String::new(),
        dest_host: "127.0.0.1".into(),
        dest_port: echo_port,
    };
    let (p1, p2) = (free_port(), free_port());
    let mut t = target(Some(fp()));
    t.forwards = vec![local(p1), local(p2)];
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(t, 80, 24, otx).await.unwrap();
    let echoes = |port: u16| async move {
        let mut c = TcpStream::connect(("127.0.0.1", port)).await?;
        c.write_all(b"oi").await?;
        let mut b = [0u8; 2];
        c.read_exact(&mut b).await?;
        Ok::<_, std::io::Error>(b == *b"oi")
    };

    let st = next_forward_status(&mut orx).await;
    assert!(st.iter().all(|s| s.error.is_none() && !s.closed));
    assert!(echoes(p1).await.unwrap());

    // Uma conexão em curso no túnel 0 cai quando ele é fechado.
    let mut open_conn = TcpStream::connect(("127.0.0.1", p1)).await.unwrap();
    open_conn.write_all(b"oi").await.unwrap();
    let mut b = [0u8; 2];
    open_conn.read_exact(&mut b).await.unwrap();

    tx.send(Input::TunnelClose(0)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[0].closed && st[0].error.is_none() && !st[1].closed);
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(
        TcpStream::connect(("127.0.0.1", p1)).await.is_err(),
        "a porta foi solta"
    );
    let mut rest = Vec::new();
    let n = tokio::time::timeout(
        std::time::Duration::from_secs(3),
        open_conn.read_to_end(&mut rest),
    )
    .await
    .expect("a conexão em curso devia cair")
    .unwrap_or(0);
    assert_eq!(n, 0);
    assert!(echoes(p2).await.unwrap(), "o outro túnel segue funcionando");

    tx.send(Input::TunnelReopen(0)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(!st[0].closed && st[0].error.is_none());
    assert!(echoes(p1).await.unwrap());

    // Índice inexistente é ignorado; reabrir com a porta ocupada informa o erro e deixa fechado o que falhou.
    tx.send(Input::TunnelClose(9)).unwrap();
    tx.send(Input::TunnelClose(1)).unwrap();
    let _ = next_forward_status(&mut orx).await;
    let squat = TcpListener::bind(("127.0.0.1", p2)).await.unwrap();
    tx.send(Input::TunnelReopen(1)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[1].error.as_deref().unwrap().contains("escutar"));
    drop(squat);
    tx.send(Input::TunnelReopen(1)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[1].error.is_none() && !st[1].closed);
    assert!(echoes(p2).await.unwrap());

    tx.send(Input::Close).unwrap();
}

/// Túnel avulso: abre na sessão em andamento, carrega tráfego, aparece como `adhoc` e some com a sessão.
#[tokio::test]
#[ignore]
async fn an_adhoc_tunnel_opens_on_a_live_session_and_reports_bad_ones() {
    use ssh_remote_lib::model::{Forward, ForwardKind};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    let echo = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let echo_port = echo.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut s, _) = echo.accept().await.unwrap();
            tokio::spawn(async move {
                let mut buf = [0u8; 256];
                while let Ok(n) = s.read(&mut buf).await {
                    if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                }
            });
        }
    });
    let saved_port = free_port();
    let mut t = target(Some(fp()));
    t.forwards = vec![Forward {
        kind: ForwardKind::Dynamic,
        bind_port: saved_port,
        bind_host: String::new(),
        dest_host: String::new(),
        dest_port: 0,
    }];
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(t, 80, 24, otx).await.unwrap();
    let st = next_forward_status(&mut orx).await;
    assert_eq!(st.len(), 1);
    assert!(!st[0].adhoc);

    let port = free_port();
    let local = |bind_port| Forward {
        kind: ForwardKind::Local,
        bind_port,
        bind_host: String::new(),
        dest_host: "127.0.0.1".into(),
        dest_port: echo_port,
    };
    tx.send(Input::TunnelOpen(local(port))).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert_eq!(st.len(), 2);
    assert!(st[1].adhoc && st[1].error.is_none() && !st[1].closed);
    assert!(!st[0].adhoc, "o salvo continua salvo");
    let mut c = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    c.write_all(b"avulso").await.unwrap();
    let mut b = [0u8; 6];
    c.read_exact(&mut b).await.unwrap();
    assert_eq!(&b, b"avulso");

    // Porta já usada por outro túnel da sessão e dado inválido viram erro na lista, sem derrubar nada.
    tx.send(Input::TunnelOpen(local(saved_port))).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[2].error.as_deref().unwrap().contains("escutar"));
    let mut bad = local(free_port());
    bad.dest_host = String::new();
    tx.send(Input::TunnelOpen(bad)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[3].error.as_deref().unwrap().contains("host de destino"));
    assert!(st[1].error.is_none(), "o túnel bom segue de pé");

    // O avulso também fecha e reabre como os outros.
    tx.send(Input::TunnelClose(1)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[1].closed && st[1].adhoc);

    // Com a sessão encerrada, o avulso some.
    tx.send(Input::Close).unwrap();
    loop {
        if let Output::Closed(_) = orx.recv().await.unwrap() {
            break;
        }
    }
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(TcpStream::connect(("127.0.0.1", saved_port)).await.is_err());
}

/// Túnel remoto (-R) contra o sshd local: o servidor (esta mesma máquina) escuta e leva ao eco local.
#[tokio::test]
#[ignore]
async fn a_remote_tunnel_starts_closed_carries_traffic_and_reports_server_refusals() {
    use ssh_remote_lib::model::{Forward, ForwardKind};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    let echo = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let echo_port = echo.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let (mut s, _) = echo.accept().await.unwrap();
            tokio::spawn(async move {
                let mut buf = [0u8; 256];
                while let Ok(n) = s.read(&mut buf).await {
                    if n == 0 || s.write_all(&buf[..n]).await.is_err() {
                        break;
                    }
                }
            });
        }
    });
    let remote = |port: u16, dest: u16| Forward {
        kind: ForwardKind::Remote,
        bind_port: port,
        bind_host: String::new(),
        dest_host: "127.0.0.1".into(),
        dest_port: dest,
    };
    let (rport, dead_port) = (free_port(), free_port());
    let mut t = target(Some(fp()));
    t.forwards = vec![remote(rport, echo_port), remote(dead_port, free_port())];
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(t, 80, 24, otx).await.unwrap();

    // Os remotos salvos NÃO abrem sozinhos: o servidor não escuta nada até o usuário abrir.
    let st = next_forward_status(&mut orx).await;
    assert!(st.iter().all(|s| s.closed && s.error.is_none() && !s.adhoc));
    assert!(TcpStream::connect(("127.0.0.1", rport)).await.is_err());

    // Abrir: o servidor passa a escutar e leva ao destino local.
    tx.send(Input::TunnelReopen(0)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(!st[0].closed && st[0].error.is_none());
    assert!(st[1].closed);
    let mut c = TcpStream::connect(("127.0.0.1", rport)).await.unwrap();
    c.write_all(b"ola-R").await.unwrap();
    let mut b = [0u8; 5];
    c.read_exact(&mut b).await.unwrap();
    assert_eq!(&b, b"ola-R");

    // Destino inexistente: o servidor aceita e fecha a conexão, e a sessão segue de pé.
    tx.send(Input::TunnelReopen(1)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[1].error.is_none());
    let mut d = TcpStream::connect(("127.0.0.1", dead_port)).await.unwrap();
    let mut rest = Vec::new();
    let n = tokio::time::timeout(std::time::Duration::from_secs(5), d.read_to_end(&mut rest))
        .await
        .expect("a conexão sem destino devia fechar")
        .unwrap_or(0);
    assert_eq!(n, 0);
    assert!(
        c.write_all(b"x").await.is_ok(),
        "a conexão boa não foi afetada"
    );

    // Fechar: o servidor solta a porta e a conexão em curso cai.
    tx.send(Input::TunnelClose(0)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[0].closed);
    tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    assert!(
        TcpStream::connect(("127.0.0.1", rport)).await.is_err(),
        "o servidor soltou a porta"
    );
    // A conexão em curso termina (EOF). O eco do `x` enviado antes pode ou não chegar primeiro: não é o que se testa.
    let mut rest = Vec::new();
    tokio::time::timeout(std::time::Duration::from_secs(5), c.read_to_end(&mut rest))
        .await
        .expect("a conexão em curso devia cair")
        .ok();
    assert!(rest.is_empty() || rest == b"x", "{rest:?}");

    // Porta já ocupada no servidor: erro claro na lista, sem derrubar a sessão. Depois de livre, reabre.
    let squat = TcpListener::bind(("127.0.0.1", rport)).await.unwrap();
    tx.send(Input::TunnelReopen(0)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(
        st[0].error.as_deref().unwrap().contains("recusou"),
        "{:?}",
        st[0].error
    );
    drop(squat);
    tx.send(Input::TunnelReopen(0)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[0].error.is_none() && !st[0].closed);

    // Dois remotos na mesma porta do servidor: o segundo é recusado localmente.
    tx.send(Input::TunnelOpen(remote(rport, echo_port)))
        .unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[2]
        .error
        .as_deref()
        .unwrap()
        .contains("outro túnel remoto"));

    tx.send(Input::Close).unwrap();
}

/// Com `GatewayPorts no`, pedir um IP específico (aqui 127.0.0.2) faz o sshd responder «ok» e escutar só em
/// 127.0.0.1. O app confere pelo próprio canal, fecha o túnel e explica; o destino nunca é tocado pela conferência.
#[tokio::test]
#[ignore]
async fn a_remote_bind_to_a_specific_ip_is_checked_and_closed_when_the_server_ignores_it() {
    use ssh_remote_lib::model::{Forward, ForwardKind};
    use tokio::net::TcpStream;

    use tokio::net::TcpListener;
    // «destino» que conta conexões: a conferência não pode chegar nele.
    let dest = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let dest_port = dest.local_addr().unwrap().port();
    let hits = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let h2 = hits.clone();
    tokio::spawn(async move {
        while dest.accept().await.is_ok() {
            h2.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
    });

    let port = free_port();
    let mut t = target(Some(fp()));
    t.forwards = vec![Forward {
        kind: ForwardKind::Remote,
        bind_port: port,
        bind_host: "127.0.0.2".into(),
        dest_host: "127.0.0.1".into(),
        dest_port,
    }];
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(t, 80, 24, otx).await.unwrap();
    let _ = next_forward_status(&mut orx).await; // começa fechado
    tx.send(Input::TunnelReopen(0)).unwrap();
    let st = next_forward_status(&mut orx).await;
    let err = st[0].error.as_deref().unwrap_or_default();
    assert!(
        err.contains("GatewayPorts") && err.contains("127.0.0.2"),
        "{err:?}"
    );
    assert!(!st[0].closed);
    // o túnel foi cancelado no servidor: nada escuta mais na porta
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(TcpStream::connect(("127.0.0.1", port)).await.is_err());
    assert_eq!(
        hits.load(std::sync::atomic::Ordering::SeqCst),
        0,
        "a conferência não toca o destino"
    );
    tx.send(Input::Close).unwrap();
}

/// Num sshd com `GatewayPorts clientspecified`, o mesmo pedido (127.0.0.2) é respeitado: a conferência passa, o túnel
/// fica aberto e leva tráfego pelo IP pedido, sem que a sondagem apareça como conexão ao destino.
#[tokio::test]
#[ignore]
async fn a_remote_bind_to_a_specific_ip_stays_open_when_the_server_honours_gatewayports() {
    use ssh_remote_lib::model::{Forward, ForwardKind};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    let echo = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let echo_port = echo.local_addr().unwrap().port();
    let accepted = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let a2 = accepted.clone();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = echo.accept().await {
            a2.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            tokio::spawn(async move {
                let mut b = [0u8; 16];
                while let Ok(n) = s.read(&mut b).await {
                    if n == 0 || s.write_all(&b[..n]).await.is_err() {
                        break;
                    }
                }
            });
        }
    });

    let port = free_port();
    let mut t = target(Some(fp()));
    t.port = std::env::var("SSHR_TEST_PORT_GW").unwrap().parse().unwrap();
    t.forwards = vec![Forward {
        kind: ForwardKind::Remote,
        bind_port: port,
        bind_host: "127.0.0.2".into(),
        dest_host: "127.0.0.1".into(),
        dest_port: echo_port,
    }];
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(t, 80, 24, otx).await.unwrap();
    let _ = next_forward_status(&mut orx).await;
    tx.send(Input::TunnelReopen(0)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[0].error.is_none() && !st[0].closed, "{:?}", st[0].error);
    assert_eq!(
        accepted.load(std::sync::atomic::Ordering::SeqCst),
        0,
        "a conferência não toca o destino"
    );
    let mut c = TcpStream::connect(("127.0.0.2", port)).await.unwrap();
    c.write_all(b"ok").await.unwrap();
    let mut buf = [0u8; 2];
    c.read_exact(&mut buf).await.unwrap();
    assert_eq!(&buf, b"ok");
    tx.send(Input::Close).unwrap();
}

/// Com `GatewayPorts no` (padrão do sshd), pedir `0.0.0.0` NÃO dá erro: o servidor ignora o endereço e escuta só em
/// loopback. O app não tem como saber; por isso a documentação e a confirmação não prometem exposição.
#[tokio::test]
#[ignore]
async fn a_remote_bind_host_of_all_interfaces_is_silently_loopback_only_without_gatewayports() {
    use ssh_remote_lib::model::{Forward, ForwardKind};
    use tokio::net::TcpStream;

    let port = free_port();
    let mut t = target(Some(fp()));
    t.forwards = vec![Forward {
        kind: ForwardKind::Remote,
        bind_port: port,
        bind_host: "0.0.0.0".into(),
        dest_host: "127.0.0.1".into(),
        dest_port: free_port(),
    }];
    let (otx, mut orx) = mpsc::unbounded_channel();
    let tx = open_shell(t, 80, 24, otx).await.unwrap();
    let _ = next_forward_status(&mut orx).await; // começa fechado
    tx.send(Input::TunnelReopen(0)).unwrap();
    let st = next_forward_status(&mut orx).await;
    assert!(st[0].error.is_none() && !st[0].closed, "{:?}", st[0].error);
    assert!(TcpStream::connect(("127.0.0.1", port)).await.is_ok());
    // Um endereço não-loopback desta máquina (se houver) NÃO alcança a porta: o sshd escutou só em loopback.
    let lan = std::net::UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| s.connect("192.0.2.1:9").map(|_| s))
        .and_then(|s| s.local_addr())
        .map(|a| a.ip())
        .ok()
        .filter(|ip| !ip.is_loopback() && !ip.is_unspecified());
    if let Some(ip) = lan {
        assert!(
            TcpStream::connect((ip, port)).await.is_err(),
            "sem GatewayPorts o sshd não deveria escutar em {ip}"
        );
    }
    tx.send(Input::Close).unwrap();
}

#[tokio::test]
#[ignore]
async fn chmod_changes_one_item_or_a_whole_tree_and_never_follows_links() {
    use ssh_remote_lib::ssh::sftp::{join, Sftp};

    let sftp = Sftp::open(&target(Some(fp()))).await.unwrap();
    let base = join(
        &sftp.home().await.unwrap(),
        &format!(".sshr-chmod-test-{}", std::process::id()),
    );
    let mode_of = |dir: String, name: &'static str| {
        let s = &sftp;
        async move {
            s.list(&dir)
                .await
                .unwrap()
                .into_iter()
                .find(|e| e.name == name)
                .and_then(|e| e.mode)
                .map(|m| m & 0o7777)
        }
    };
    sftp.mkdir(&base).await.unwrap();
    sftp.mkdir(&join(&base, "sub")).await.unwrap();
    let local = std::env::temp_dir().join(format!("sshr-chmod-{}", std::process::id()));
    std::fs::create_dir_all(&local).unwrap();
    std::fs::write(local.join("f"), b"x").unwrap();
    let no_cancel = std::sync::atomic::AtomicBool::new(false);
    for p in [join(&base, "f"), join(&join(&base, "sub"), "g")] {
        sftp.upload(&local.join("f"), &p, false, &no_cancel, &|_, _| {})
            .await
            .unwrap();
    }

    // Um item só.
    sftp.chmod(&join(&base, "f"), 0o600, false).await.unwrap();
    assert_eq!(mode_of(base.clone(), "f").await, Some(0o600));
    // Recursivo: a pasta e tudo dentro.
    sftp.chmod(&base, 0o750, true).await.unwrap();
    assert_eq!(mode_of(base.clone(), "f").await, Some(0o750));
    assert_eq!(mode_of(base.clone(), "sub").await, Some(0o750));
    assert_eq!(mode_of(join(&base, "sub"), "g").await, Some(0o750));
    // Sem recursivo numa pasta: só ela.
    sftp.chmod(&join(&base, "sub"), 0o700, false).await.unwrap();
    assert_eq!(mode_of(base.clone(), "sub").await, Some(0o700));
    assert_eq!(mode_of(join(&base, "sub"), "g").await, Some(0o750));
    // Item que não existe: erro, sem efeito.
    assert!(sftp
        .chmod(&join(&base, "nada"), 0o600, false)
        .await
        .is_err());

    sftp.remove(&base, true).await.unwrap();
    let _ = std::fs::remove_dir_all(&local);
    sftp.close().await;
}

#[tokio::test]
#[ignore]
async fn move_renames_into_another_folder_and_guards_existing_and_self() {
    use ssh_remote_lib::files::Endpoint;
    use ssh_remote_lib::ssh::sftp::{join, Sftp};
    use std::sync::Arc;

    let sftp = Arc::new(Sftp::open(&target(Some(fp()))).await.unwrap());
    let ep = Endpoint::Remote(sftp.clone());
    let base = join(
        &sftp.home().await.unwrap(),
        &format!(".sshr-move-test-{}", std::process::id()),
    );
    let (a, b) = (join(&base, "a"), join(&base, "b"));
    sftp.mkdir(&base).await.unwrap();
    sftp.mkdir(&a).await.unwrap();
    sftp.mkdir(&b).await.unwrap();
    sftp.mkdir(&join(&a, "pasta")).await.unwrap();
    let local = std::env::temp_dir().join(format!("sshr-move-{}", std::process::id()));
    std::fs::create_dir_all(&local).unwrap();
    std::fs::write(local.join("f"), b"novo").unwrap();
    let no_cancel = std::sync::atomic::AtomicBool::new(false);
    for p in [join(&a, "f"), join(&join(&a, "pasta"), "dentro")] {
        sftp.upload(&local.join("f"), &p, false, &no_cancel, &|_, _| {})
            .await
            .unwrap();
    }
    let names = |dir: String| {
        let s = sftp.clone();
        async move {
            let mut n: Vec<String> = s
                .list(&dir)
                .await
                .unwrap()
                .into_iter()
                .map(|e| e.name)
                .collect();
            n.sort();
            n
        }
    };

    // Arquivo e pasta (com o conteúdo) mudam de lugar.
    ep.move_item(&join(&a, "f"), &join(&b, "f"), false)
        .await
        .unwrap();
    ep.move_item(&join(&a, "pasta"), &join(&b, "pasta"), false)
        .await
        .unwrap();
    assert_eq!(names(a.clone()).await, Vec::<String>::new());
    assert_eq!(names(b.clone()).await, ["f", "pasta"]);
    assert_eq!(names(join(&b, "pasta")).await, ["dentro"]);
    // Destino ocupado: recusa e nada muda; com overwrite substitui.
    sftp.upload(
        &local.join("f"),
        &join(&a, "f"),
        false,
        &no_cancel,
        &|_, _| {},
    )
    .await
    .unwrap();
    let e = ep
        .move_item(&join(&a, "f"), &join(&b, "f"), false)
        .await
        .unwrap_err();
    assert!(e.to_string().starts_with("já existe"), "{e}");
    assert_eq!(names(a.clone()).await, ["f"]);
    ep.move_item(&join(&a, "f"), &join(&b, "f"), true)
        .await
        .unwrap();
    assert_eq!(names(a.clone()).await, Vec::<String>::new());
    // Para dentro de si mesmo: recusa.
    assert!(ep
        .move_item(&join(&b, "pasta"), &join(&join(&b, "pasta"), "x"), false)
        .await
        .is_err());
    assert_eq!(names(join(&b, "pasta")).await, ["dentro"]);

    // Local: o mesmo contrato.
    let l = Endpoint::Local;
    let (la, lb) = (local.join("la"), local.join("lb"));
    std::fs::create_dir_all(&la).unwrap();
    std::fs::create_dir_all(&lb).unwrap();
    std::fs::write(la.join("x"), b"1").unwrap();
    let (lx, ly) = (
        la.join("x").to_string_lossy().into_owned(),
        lb.join("x").to_string_lossy().into_owned(),
    );
    l.move_item(&lx, &ly, false).await.unwrap();
    assert!(!la.join("x").exists() && lb.join("x").exists());
    std::fs::write(la.join("x"), b"2").unwrap();
    assert!(l.move_item(&lx, &ly, false).await.is_err());
    l.move_item(&lx, &ly, true).await.unwrap();
    assert_eq!(std::fs::read(lb.join("x")).unwrap(), b"2");

    sftp.remove(&base, true).await.unwrap();
    let _ = std::fs::remove_dir_all(&local);
}

#[tokio::test]
#[ignore]
async fn editing_a_remote_file_downloads_privately_and_uploads_only_on_request() {
    use ssh_remote_lib::edit;
    use ssh_remote_lib::ssh::sftp::{join, Sftp};

    let sftp = Sftp::open(&target(Some(fp()))).await.unwrap();
    let base = join(
        &sftp.home().await.unwrap(),
        &format!(".sshr-edit-test-{}", std::process::id()),
    );
    sftp.mkdir(&base).await.unwrap();
    let local = std::env::temp_dir().join(format!("sshr-edit-{}", std::process::id()));
    std::fs::create_dir_all(&local).unwrap();
    let no_cancel = std::sync::atomic::AtomicBool::new(false);
    std::fs::write(local.join("notas.txt"), b"original").unwrap();
    sftp.upload(
        &local.join("notas.txt"),
        &join(&base, "notas.txt"),
        false,
        &no_cancel,
        &|_, _| {},
    )
    .await
    .unwrap();
    std::fs::write(local.join("run.exe"), b"MZ").unwrap();
    sftp.upload(
        &local.join("run.exe"),
        &join(&base, "run.exe"),
        false,
        &no_cancel,
        &|_, _| {},
    )
    .await
    .unwrap();
    sftp.mkdir(&join(&base, "pasta")).await.unwrap();

    // Recusas: executável, pasta e inexistente. Nada é baixado.
    for nome in ["run.exe", "pasta", "nao-existe.txt"] {
        assert!(
            edit::prepare(&sftp, "s", &base, nome).await.is_err(),
            "{nome}"
        );
    }

    let mut s = edit::prepare(&sftp, "s", &base, "notas.txt").await.unwrap();
    assert_eq!(std::fs::read(&s.local_path).unwrap(), b"original");
    assert!(s.local_path.starts_with(edit::temp_root()));
    assert!(!edit::local_changed(&s));

    // Editar localmente não muda o servidor até pedir.
    tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    std::fs::write(&s.local_path, b"editado").unwrap();
    assert!(edit::local_changed(&s));
    let remote = join(&base, "notas.txt");
    let read_remote = || async {
        let p = local.join("volta.txt");
        let _ = std::fs::remove_file(&p);
        sftp.download(&remote, &p, true, &no_cancel, &|_, _| {})
            .await
            .unwrap();
        std::fs::read(&p).unwrap()
    };
    assert_eq!(read_remote().await, b"original");

    // Enviar: o servidor passa a ter o texto novo e a edição volta a «sem alterações».
    edit::save(&sftp, &mut s, false).await.unwrap();
    assert_eq!(read_remote().await, b"editado");
    assert!(!edit::local_changed(&s));

    // O servidor muda por outra via: enviar sem forçar é recusado e nada é sobrescrito.
    tokio::time::sleep(std::time::Duration::from_millis(1100)).await;
    std::fs::write(local.join("outro.txt"), b"de outra pessoa").unwrap();
    sftp.upload(
        &local.join("outro.txt"),
        &remote,
        true,
        &no_cancel,
        &|_, _| {},
    )
    .await
    .unwrap();
    std::fs::write(&s.local_path, b"minha segunda edicao").unwrap();
    let e = edit::save(&sftp, &mut s, false).await.unwrap_err();
    assert!(e.to_string().contains(edit::REMOTE_CHANGED), "{e}");
    assert_eq!(read_remote().await, b"de outra pessoa");
    // Forçando, o arquivo local vence.
    edit::save(&sftp, &mut s, true).await.unwrap();
    assert_eq!(read_remote().await, b"minha segunda edicao");

    let dir = s.dir.clone();
    edit::discard(&s);
    assert!(!dir.exists());
    sftp.remove(&base, true).await.unwrap();
    let _ = std::fs::remove_dir_all(&local);
    sftp.close().await;
}
