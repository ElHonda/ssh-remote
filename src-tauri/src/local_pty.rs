//! Terminal local por PTY (ConPTY no Windows, openpty no Unix): fala o mesmo contrato das sessões SSH
//! (`Input`/`Output`), então log, busca, cores e F2 funcionam como nas abas remotas.
//! Só roda o programa que o usuário escolheu ao abrir a aba; o programa e os argumentos vão como vetor, sem shell.

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use tokio::sync::mpsc::{self, UnboundedSender};

use crate::ssh::session::{CloseReason, Input, Output, SshError};

/// O que roda no terminal local: programa, argumentos e rótulo (para a aba e o log).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalSpec {
    pub program: String,
    pub args: Vec<String>,
    pub label: String,
}

/// Shell padrão do sistema: PowerShell (ou `cmd`) no Windows; `$SHELL` (ou `/bin/sh`) no Linux/macOS.
pub fn default_shell() -> LocalSpec {
    #[cfg(windows)]
    {
        let found = |exe: &str| which_in_path(exe).is_some();
        let (program, label) = if found("pwsh.exe") {
            ("pwsh.exe", "PowerShell")
        } else if found("powershell.exe") {
            ("powershell.exe", "PowerShell")
        } else {
            ("cmd.exe", "Prompt de Comando")
        };
        LocalSpec {
            program: program.into(),
            args: if program == "cmd.exe" {
                vec![]
            } else {
                vec!["-NoLogo".into()]
            },
            label: label.into(),
        }
    }
    #[cfg(not(windows))]
    {
        let shell = std::env::var("SHELL")
            .ok()
            .filter(|s| s.starts_with('/') && std::path::Path::new(s).exists())
            .unwrap_or_else(|| "/bin/sh".into());
        let label = std::path::Path::new(&shell)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "sh".into());
        LocalSpec {
            program: shell,
            args: vec![],
            label,
        }
    }
}

#[cfg(windows)]
fn which_in_path(exe: &str) -> Option<std::path::PathBuf> {
    std::env::var_os("PATH").and_then(|p| {
        std::env::split_paths(&p)
            .map(|d| d.join(exe))
            .find(|c| c.is_file())
    })
}

fn pty_err<E: std::fmt::Display>(e: E) -> SshError {
    SshError::Other(e.to_string())
}

/// Abre o programa num PTY. Devolve o canal de entrada; a saída e o fim saem por `out`.
pub fn open_local(
    spec: &LocalSpec,
    cols: u32,
    rows: u32,
    out: UnboundedSender<Output>,
) -> Result<UnboundedSender<Input>, SshError> {
    let size = |c: u32, r: u32| PtySize {
        rows: r.clamp(1, 1000) as u16,
        cols: c.clamp(1, 1000) as u16,
        pixel_width: 0,
        pixel_height: 0,
    };
    let pair = native_pty_system()
        .openpty(size(cols, rows))
        .map_err(pty_err)?;
    let mut cmd = CommandBuilder::new(&spec.program);
    cmd.args(&spec.args);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    if let Some(home) = dirs::home_dir() {
        cmd.cwd(home);
    }
    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| SshError::Other(format!("não foi possível abrir {}: {e}", spec.label)))?;
    drop(pair.slave); // o lado do programa fica só com o processo filho (senão a leitura nunca acaba)
    let mut reader = pair.master.try_clone_reader().map_err(pty_err)?;
    let mut writer = pair.master.take_writer().map_err(pty_err)?;
    let killer: Box<dyn ChildKiller + Send + Sync> = child.clone_killer();
    let master: Arc<Mutex<Box<dyn MasterPty + Send>>> = Arc::new(Mutex::new(pair.master));
    let closed_here = Arc::new(std::sync::atomic::AtomicBool::new(false));

    // Saída: lê até o fim do PTY, depois espera o processo e informa como acabou.
    {
        let out = out.clone();
        let closed_here = closed_here.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        if out.send(Output::Data(buf[..n].to_vec())).is_err() {
                            break;
                        }
                    }
                }
            }
            let code = child.wait().map(|s| s.exit_code()).unwrap_or(1);
            let reason = if closed_here.load(std::sync::atomic::Ordering::SeqCst) {
                CloseReason::Local
            } else {
                CloseReason::Exited(code)
            };
            let _ = out.send(Output::Closed(reason));
        });
    }

    // Entrada: teclas, redimensionamento e fechar. Termina quando o canal de entrada é descartado.
    let (tx, mut rx) = mpsc::unbounded_channel::<Input>();
    std::thread::spawn(move || {
        let mut killer = killer;
        while let Some(i) = rx.blocking_recv() {
            match i {
                Input::Data(d) => {
                    if writer.write_all(&d).and_then(|_| writer.flush()).is_err() {
                        break;
                    }
                }
                Input::Resize { cols, rows } => {
                    let m = master.lock().unwrap_or_else(|e| e.into_inner());
                    let _ = m.resize(size(cols, rows));
                }
                Input::Close => {
                    closed_here.store(true, std::sync::atomic::Ordering::SeqCst);
                    let _ = killer.kill();
                    break;
                }
                // Túneis só existem em sessões SSH.
                Input::TunnelClose(_) | Input::TunnelReopen(_) | Input::TunnelOpen(_) => {}
            }
        }
        // Canal descartado (aba fechada sem `Close`): não deixa o processo órfão.
        if !closed_here.load(std::sync::atomic::Ordering::SeqCst) {
            closed_here.store(true, std::sync::atomic::Ordering::SeqCst);
            let _ = killer.kill();
        }
    });
    Ok(tx)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::time::Duration;

    async fn collect_until(
        rx: &mut mpsc::UnboundedReceiver<Output>,
        needle: &str,
    ) -> (String, Option<CloseReason>) {
        let mut text = String::new();
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        while tokio::time::Instant::now() < deadline {
            match tokio::time::timeout(Duration::from_millis(200), rx.recv()).await {
                Ok(Some(Output::Data(d))) => {
                    text.push_str(&String::from_utf8_lossy(&d));
                    if text.contains(needle) {
                        return (text, None);
                    }
                }
                Ok(Some(Output::Closed(r))) => return (text, Some(r)),
                Ok(Some(Output::Forwards(_))) => {}
                Ok(None) => break,
                Err(_) => {}
            }
        }
        (text, None)
    }

    fn sh() -> LocalSpec {
        LocalSpec {
            program: "/bin/sh".into(),
            args: vec![],
            label: "sh".into(),
        }
    }

    #[tokio::test]
    async fn a_local_shell_echoes_input_resizes_and_reports_the_exit_code() {
        let (otx, mut orx) = mpsc::unbounded_channel();
        let tx = open_local(&sh(), 80, 24, otx).unwrap();
        tx.send(Input::Data(b"echo $((6*7))\n".to_vec())).unwrap();
        let (text, _) = collect_until(&mut orx, "42").await;
        assert!(text.contains("42"), "{text:?}");
        tx.send(Input::Resize {
            cols: 100,
            rows: 30,
        })
        .unwrap();
        tx.send(Input::Data(b"stty size\n".to_vec())).unwrap();
        let (text, _) = collect_until(&mut orx, "30 100").await;
        assert!(text.contains("30 100"), "{text:?}");
        tx.send(Input::Data(b"exit 7\n".to_vec())).unwrap();
        let (_, closed) = collect_until(&mut orx, "\u{0}nunca").await;
        assert_eq!(closed, Some(CloseReason::Exited(7)));
    }

    #[tokio::test]
    async fn closing_kills_the_process_and_reports_a_local_close() {
        let (otx, mut orx) = mpsc::unbounded_channel();
        let tx = open_local(&sh(), 80, 24, otx).unwrap();
        tx.send(Input::Data(b"sleep 600\n".to_vec())).unwrap();
        tx.send(Input::Close).unwrap();
        let (_, closed) = collect_until(&mut orx, "\u{0}nunca").await;
        assert_eq!(closed, Some(CloseReason::Local));
    }

    #[tokio::test]
    async fn the_program_and_arguments_never_go_through_a_shell() {
        let spec = LocalSpec {
            program: "/bin/echo".into(),
            args: vec!["oi; echo HACK $(id)".into()],
            label: "echo".into(),
        };
        let (otx, mut orx) = mpsc::unbounded_channel();
        let _tx = open_local(&spec, 80, 24, otx).unwrap();
        let (text, closed) = collect_until(&mut orx, "\u{0}nunca").await;
        assert!(text.contains("oi; echo HACK $(id)"), "{text:?}");
        assert!(!text.contains("uid="));
        assert_eq!(closed, Some(CloseReason::Exited(0)));
    }

    #[tokio::test]
    async fn a_missing_program_is_an_error_not_a_dead_tab() {
        let spec = LocalSpec {
            program: "/nao/existe".into(),
            args: vec![],
            label: "x".into(),
        };
        let (otx, _orx) = mpsc::unbounded_channel();
        assert!(open_local(&spec, 80, 24, otx).is_err());
    }

    #[test]
    fn the_default_shell_is_an_existing_absolute_path_on_unix() {
        let s = default_shell();
        assert!(s.program.starts_with('/'));
        assert!(std::path::Path::new(&s.program).exists());
        assert!(!s.label.is_empty());
    }
}
