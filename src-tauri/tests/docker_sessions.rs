//! Ciclo de vida de sessões contra servidores SSH em Docker: motivos de fechamento, quedas,
//! reconexão, concorrência, vazamento de recursos e integridade de E/S.
//! Rode com `mise run test:docker` (serial). Contêineres "vítima" são criados e removidos aqui.

use ssh_remote_lib::ssh::session::{
    open_shell, probe, Auth, CloseReason, Input, Keepalive, Output, Target,
};
use std::process::Command;
use std::time::Duration;
use tokio::sync::mpsc::{self, UnboundedReceiver, UnboundedSender};
use tokio::time::timeout;

fn env(k: &str) -> String {
    std::env::var(k).unwrap_or_else(|_| panic!("{k} não definida (use `mise run test:docker`)"))
}

fn docker(args: &[&str]) -> String {
    let o = Command::new("docker").args(args).output().expect("docker");
    String::from_utf8_lossy(&o.stdout).trim().to_string()
}

fn fast_keepalive() -> Keepalive {
    Keepalive {
        interval: Duration::from_secs(1),
        max: 2,
    }
}

fn target(host: &str, port: u16, fp: &str, via: Vec<Target>) -> Target {
    Target {
        host: host.into(),
        port,
        user: "tester".into(),
        auth: Auth::Password("tester-pass".into()),
        known_fingerprint: Some(fp.into()),
        via,
        keepalive: fast_keepalive(),
        forwards: vec![],
    }
}

fn jump() -> Target {
    target(
        "127.0.0.1",
        env("SSHR_JUMP_PORT").parse().unwrap(),
        &env("SSHR_JUMP_FP"),
        vec![],
    )
}

fn inner() -> Target {
    target("sshr-target", 22, &env("SSHR_TARGET_FP"), vec![jump()])
}

type Session = (UnboundedSender<Input>, UnboundedReceiver<Output>);

async fn open(t: Target) -> Session {
    let (otx, orx) = mpsc::unbounded_channel();
    let tx = timeout(Duration::from_secs(20), open_shell(t, 80, 24, otx))
        .await
        .expect("timeout ao abrir")
        .expect("falha ao abrir");
    (tx, orx)
}

/// Lê até `Closed`; falha se passar de `limit`.
async fn drain(rx: &mut UnboundedReceiver<Output>, limit: Duration) -> (Vec<u8>, CloseReason) {
    let mut all = Vec::new();
    let r = timeout(limit, async {
        loop {
            match rx.recv().await {
                Some(Output::Data(d)) => all.extend(d),
                Some(Output::Closed(r)) => return r,
                Some(Output::Forwards(_)) => {}
                None => panic!("canal de saída fechou sem Closed"),
            }
        }
    })
    .await;
    match r {
        Ok(reason) => (all, reason),
        Err(_) => panic!(
            "sessão não terminou em {limit:?}; saída parcial: {}",
            String::from_utf8_lossy(&all)
        ),
    }
}

/// Lê até a saída conter `needle` (ou estourar o tempo).
async fn wait_for(rx: &mut UnboundedReceiver<Output>, needle: &str, limit: Duration) -> String {
    let mut all = Vec::new();
    let _ = timeout(limit, async {
        while let Some(o) = rx.recv().await {
            if let Output::Data(d) = o {
                all.extend(d);
                if String::from_utf8_lossy(&all).contains(needle) {
                    return;
                }
            }
        }
    })
    .await;
    let s = String::from_utf8_lossy(&all).into_owned();
    assert!(s.contains(needle), "esperava {needle:?} em: {s:?}");
    s
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// Contêiner SSH descartável que o teste pode matar, pausar e reiniciar.
struct Victim {
    name: String,
    port: u16,
    fp: String,
}

impl Victim {
    fn start(tag: &str) -> Victim {
        let name = format!("sshr-victim-{}-{tag}", std::process::id());
        let port = free_port();
        docker(&[
            "run",
            "-d",
            "--name",
            &name,
            "--network",
            "sshr-test-net",
            "-p",
            &format!("127.0.0.1:{port}:22"),
            "sshr-test-sshd",
        ]);
        let mut fp = String::new();
        for _ in 0..60 {
            let out = docker(&[
                "exec",
                &name,
                "ssh-keygen",
                "-lf",
                "/etc/ssh/ssh_host_ed25519_key.pub",
            ]);
            if let Some(f) = out.split_whitespace().nth(1) {
                fp = f.to_string();
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        assert!(!fp.is_empty(), "vítima sem chave de host");
        Victim { name, port, fp }
    }

    fn target(&self) -> Target {
        target("127.0.0.1", self.port, &self.fp, vec![])
    }

    /// Espera o sshd responder de novo (após start/restart/unpause).
    async fn wait_ready(&self) {
        for _ in 0..80 {
            if let Ok(Ok(())) = timeout(Duration::from_secs(3), probe(&self.target())).await {
                return;
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        panic!("vítima {} não voltou", self.name);
    }
}

impl Drop for Victim {
    fn drop(&mut self) {
        let _ = Command::new("docker")
            .args(["rm", "-f", &self.name])
            .output();
    }
}

/// Texto visível de uma linha de terminal: sem sequências ESC[...x e com `\r` aplicado (vale o último trecho).
fn visible(line: &str) -> String {
    let mut clean = String::new();
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            while let Some(&n) = chars.peek() {
                chars.next();
                if n.is_ascii_alphabetic() {
                    break;
                }
            }
        } else {
            clean.push(c);
        }
    }
    clean
        .rsplit('\r')
        .find(|p| !p.is_empty())
        .unwrap_or("")
        .to_string()
}

fn open_fds() -> usize {
    std::fs::read_dir("/proc/self/fd").unwrap().count()
}

// ---------- motivos de fechamento ----------

#[tokio::test]
#[ignore]
async fn exit_codes_are_reported_exactly() {
    for code in [0u32, 1, 2, 42, 127, 255] {
        let (tx, mut rx) = open(jump()).await;
        tx.send(Input::Data(format!("exit {code}\n").into_bytes()))
            .unwrap();
        let (_, reason) = drain(&mut rx, Duration::from_secs(15)).await;
        assert_eq!(reason, CloseReason::Exited(code), "exit {code}");
    }
}

#[tokio::test]
#[ignore]
async fn output_before_exit_is_never_lost() {
    for i in 0..20 {
        let (tx, mut rx) = open(jump()).await;
        tx.send(Input::Data(
            format!("echo ultima-linha-{i}-$((6*7)); exit 3\n").into_bytes(),
        ))
        .unwrap();
        let (out, reason) = drain(&mut rx, Duration::from_secs(15)).await;
        assert_eq!(reason, CloseReason::Exited(3));
        assert!(
            String::from_utf8_lossy(&out).contains(&format!("ultima-linha-{i}-42")),
            "rodada {i}"
        );
    }
}

#[tokio::test]
#[ignore]
async fn local_close_and_dropped_handle_are_local() {
    let (tx, mut rx) = open(jump()).await;
    tx.send(Input::Close).unwrap();
    assert_eq!(
        drain(&mut rx, Duration::from_secs(10)).await.1,
        CloseReason::Local
    );

    // Descartar o último remetente também encerra a sessão localmente.
    let (tx, mut rx) = open(jump()).await;
    drop(tx);
    assert_eq!(
        drain(&mut rx, Duration::from_secs(10)).await.1,
        CloseReason::Local
    );
}

#[tokio::test]
#[ignore]
async fn signal_exit_is_an_exit_not_a_drop() {
    let (tx, mut rx) = open(jump()).await;
    tx.send(Input::Data(b"kill -9 $$\n".to_vec())).unwrap();
    let (_, reason) = drain(&mut rx, Duration::from_secs(15)).await;
    assert!(
        matches!(reason, CloseReason::Exited(_)),
        "morto por sinal não é queda: {reason:?}"
    );
}

// ---------- quedas ----------

#[tokio::test]
#[ignore]
async fn killed_server_is_a_drop() {
    let v = Victim::start("kill");
    let (_tx, mut rx) = open(v.target()).await;
    docker(&["kill", &v.name]);
    let (_, reason) = drain(&mut rx, Duration::from_secs(15)).await;
    assert!(matches!(reason, CloseReason::Dropped(_)), "{reason:?}");
}

#[tokio::test]
#[ignore]
async fn silent_blackhole_is_detected_by_keepalive() {
    let v = Victim::start("pause");
    let (tx, mut rx) = open(v.target()).await;
    wait_for_prompt(&tx, &mut rx).await;
    let t0 = std::time::Instant::now();
    docker(&["pause", &v.name]);
    // Sem RST nem FIN: só o keepalive (1s x 2) revela. Folga larga contra CI lento.
    let (_, reason) = drain(&mut rx, Duration::from_secs(30)).await;
    assert!(matches!(reason, CloseReason::Dropped(_)), "{reason:?}");
    assert!(
        t0.elapsed() < Duration::from_secs(25),
        "detecção lenta: {:?}",
        t0.elapsed()
    );
    docker(&["unpause", &v.name]);
}

async fn wait_for_prompt(tx: &UnboundedSender<Input>, rx: &mut UnboundedReceiver<Output>) {
    tx.send(Input::Data(b"echo pronto-$((6*7))\n".to_vec()))
        .unwrap();
    wait_for(rx, "pronto-42", Duration::from_secs(15)).await;
}

#[tokio::test]
#[ignore]
async fn reconnect_survives_repeated_server_restarts() {
    let v = Victim::start("restart");
    for cycle in 0..6 {
        let (tx, mut rx) = open(v.target()).await;
        tx.send(Input::Data(
            format!("echo ciclo-{cycle}-$((6*7))\n").into_bytes(),
        ))
        .unwrap();
        wait_for(
            &mut rx,
            &format!("ciclo-{cycle}-42"),
            Duration::from_secs(15),
        )
        .await;
        docker(&["restart", "-t", "0", &v.name]);
        let (_, reason) = drain(&mut rx, Duration::from_secs(20)).await;
        assert!(
            matches!(reason, CloseReason::Dropped(_)),
            "ciclo {cycle}: {reason:?}"
        );
        v.wait_ready().await;
    }
}

#[tokio::test]
#[ignore]
async fn jump_host_loss_drops_the_inner_session() {
    let v = Victim::start("jumpdrop");
    let inner = target("sshr-target", 22, &env("SSHR_TARGET_FP"), vec![v.target()]);
    let (tx, mut rx) = open(inner).await;
    wait_for_prompt(&tx, &mut rx).await;
    docker(&["kill", &v.name]);
    let (_, reason) = drain(&mut rx, Duration::from_secs(20)).await;
    assert!(matches!(reason, CloseReason::Dropped(_)), "{reason:?}");
}

#[tokio::test]
#[ignore]
async fn dropped_session_does_not_affect_other_sessions() {
    let v = Victim::start("isolate");
    let (_ta, mut ra) = open(v.target()).await;
    let (tb, mut rb) = open(jump()).await;
    docker(&["kill", &v.name]);
    assert!(matches!(
        drain(&mut ra, Duration::from_secs(15)).await.1,
        CloseReason::Dropped(_)
    ));
    tb.send(Input::Data(b"echo outra-viva-$((6*7))\n".to_vec()))
        .unwrap();
    wait_for(&mut rb, "outra-viva-42", Duration::from_secs(10)).await;
}

// ---------- concorrência e recursos ----------

#[tokio::test]
#[ignore]
async fn fifty_concurrent_sessions_do_not_cross_streams() {
    let mut set = tokio::task::JoinSet::new();
    for i in 0..50u32 {
        set.spawn(async move {
            let (tx, mut rx) = open(jump()).await;
            tx.send(Input::Data(
                format!("echo marca-{i}-fim; exit {}\n", i % 7).into_bytes(),
            ))
            .unwrap();
            let (out, reason) = drain(&mut rx, Duration::from_secs(60)).await;
            (i, String::from_utf8_lossy(&out).into_owned(), reason)
        });
    }
    let mut seen = 0;
    while let Some(r) = set.join_next().await {
        let (i, out, reason) = r.expect("tarefa");
        assert!(
            out.contains(&format!("marca-{i}-fim")),
            "sessão {i} sem a própria marca"
        );
        for j in (0..50).filter(|j| *j != i) {
            assert!(
                !out.contains(&format!("marca-{j}-fim")),
                "sessão {i} recebeu a marca de {j}"
            );
        }
        assert_eq!(reason, CloseReason::Exited(i % 7), "sessão {i}");
        seen += 1;
    }
    assert_eq!(seen, 50);
}

#[tokio::test]
#[ignore]
async fn no_descriptor_leak_over_hundreds_of_connections() {
    // Aquecimento: pools internos, resolvedor etc. alocam uma vez.
    for _ in 0..3 {
        let (tx, mut rx) = open(jump()).await;
        tx.send(Input::Close).unwrap();
        drain(&mut rx, Duration::from_secs(10)).await;
        probe(&jump()).await.unwrap();
    }
    tokio::time::sleep(Duration::from_millis(300)).await;
    let before = open_fds();

    for _ in 0..120 {
        let (tx, mut rx) = open(jump()).await;
        tx.send(Input::Close).unwrap();
        drain(&mut rx, Duration::from_secs(10)).await;
    }
    for _ in 0..120 {
        probe(&jump()).await.unwrap();
    }
    // Sessões em salto também.
    for _ in 0..30 {
        let (tx, mut rx) = open(inner()).await;
        tx.send(Input::Close).unwrap();
        drain(&mut rx, Duration::from_secs(10)).await;
    }
    tokio::time::sleep(Duration::from_millis(500)).await;
    let after = open_fds();
    assert!(after <= before + 4, "descritores: {before} -> {after}");
}

// ---------- integridade de E/S ----------

#[tokio::test]
#[ignore]
async fn large_output_arrives_complete_and_in_order() {
    let (tx, mut rx) = open(jump()).await;
    tx.send(Input::Data(
        b"seq 1 200000; echo FIM-$((6*7)); exit\n".to_vec(),
    ))
    .unwrap();
    let (out, reason) = drain(&mut rx, Duration::from_secs(60)).await;
    assert_eq!(reason, CloseReason::Exited(0));
    let text = String::from_utf8_lossy(&out);
    let mut expected = 1u32;
    for line in text.lines().map(visible) {
        if let Ok(n) = line.trim().parse::<u32>() {
            assert_eq!(n, expected, "ordem/perda perto de {expected}");
            expected += 1;
        }
    }
    assert_eq!(expected, 200_001, "faltaram linhas");
    assert!(text.contains("FIM-42"));
}

#[tokio::test]
#[ignore]
async fn large_input_arrives_intact() {
    use std::fmt::Write;
    // ~300 KB em linhas curtas (o modo canônico do PTY limita linhas a ~4 KB).
    let mut blob = String::new();
    for i in 0..4000 {
        writeln!(
            blob,
            "linha-{i:05}-{}",
            "abcdefghijklmnopqrstuvwxyz0123456789".repeat(2)
        )
        .unwrap();
    }
    let expected = {
        let mut p = Command::new("sha256sum")
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        use std::io::Write as _;
        p.stdin.take().unwrap().write_all(blob.as_bytes()).unwrap();
        let o = p.wait_with_output().unwrap();
        String::from_utf8_lossy(&o.stdout)
            .split_whitespace()
            .next()
            .unwrap()
            .to_string()
    };

    let (tx, mut rx) = open(jump()).await;
    tx.send(Input::Data(b"stty -echo; cat > /tmp/blob\n".to_vec()))
        .unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    for chunk in blob.as_bytes().chunks(1000) {
        tx.send(Input::Data(chunk.to_vec())).unwrap();
    }
    tx.send(Input::Data(b"\x04".to_vec())).unwrap(); // Ctrl-D no início da linha: EOF
    tx.send(Input::Data(
        b"sha256sum /tmp/blob; wc -c < /tmp/blob; exit\n".to_vec(),
    ))
    .unwrap();
    let (out, _) = drain(&mut rx, Duration::from_secs(60)).await;
    let text = String::from_utf8_lossy(&out);
    assert!(
        text.contains(&expected),
        "checksum divergente; esperado {expected}; saída: {text}"
    );
    assert!(
        text.contains(&blob.len().to_string()),
        "tamanho divergente: {text}"
    );
}

#[tokio::test]
#[ignore]
async fn resize_reaches_the_remote_pty() {
    let (tx, mut rx) = open(jump()).await;
    tx.send(Input::Resize {
        cols: 132,
        rows: 50,
    })
    .unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    tx.send(Input::Data(b"stty size\n".to_vec())).unwrap();
    wait_for(&mut rx, "50 132", Duration::from_secs(10)).await;
    tx.send(Input::Resize { cols: 90, rows: 30 }).unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    tx.send(Input::Data(b"stty size\n".to_vec())).unwrap();
    wait_for(&mut rx, "30 90", Duration::from_secs(10)).await;
}
