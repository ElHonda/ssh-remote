//! WSL (Windows Subsystem for Linux): descoberta das distribuições, caminhos Linux ↔ UNC e `chmod`.
//!
//! Tudo aqui é do computador do usuário. A descoberta (`wsl.exe -l -v`) só lê. O `chmod` roda
//! `wsl.exe -d <distro> -e chmod …` por ação explícita do usuário, com os argumentos em vetor (nunca por shell).

use serde::Serialize;
#[cfg(test)]
use std::path::Path;
use std::path::PathBuf;

use crate::ssh::session::SshError;

/// Uma distribuição instalada.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Distro {
    pub name: String,
    pub default: bool,
    pub running: bool,
    pub version: Option<u8>,
}

/// Resposta de `wsl_distros`: o que foi achado e, se não deu, por quê (WSL ausente, desativado…).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
pub struct WslInfo {
    pub available: bool,
    pub distros: Vec<Distro>,
    pub note: Option<String>,
}

/// `wsl.exe` escreve em UTF-16 LE (com ou sem BOM). Decodifica sem perder linhas.
pub fn decode_output(bytes: &[u8]) -> String {
    let b = bytes.strip_prefix(&[0xFF, 0xFE]).unwrap_or(bytes);
    if !b.contains(&0) {
        return String::from_utf8_lossy(b).into_owned(); // UTF-8 (WSL_UTF8=1 ou versões novas)
    }
    let units: Vec<u16> = b
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| u16::from_le_bytes(*c))
        .collect();
    String::from_utf16_lossy(&units)
}

/// Nome de distro aceitável como argumento (nunca passa por shell; ainda assim só o que o WSL permite).
pub fn valid_distro_name(n: &str) -> bool {
    !n.is_empty()
        && n.len() <= 128
        && n.chars().all(|c| c.is_alphanumeric() || "-_. ".contains(c))
        && !n.starts_with(' ')
        && !n.ends_with(' ')
}

/// Lê a saída de `wsl.exe -l -v` (colunas `NAME STATE VERSION`; `*` marca a padrão). O cabeçalho é traduzido
/// conforme o idioma do Windows, então é ignorado pela posição, não pelo texto.
pub fn parse_list_verbose(out: &str) -> Vec<Distro> {
    let mut lines = out
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.trim().is_empty());
    lines.next(); // cabeçalho
    lines
        .filter_map(|l| {
            let default = l.trim_start().starts_with('*');
            let body = l.trim_start().trim_start_matches('*').trim();
            let mut parts: Vec<&str> = body.split_whitespace().collect();
            let version = parts.pop().and_then(|v| v.parse::<u8>().ok());
            let state = parts.pop()?;
            let name = parts.join(" ");
            valid_distro_name(&name).then(|| Distro {
                name,
                default,
                running: state.eq_ignore_ascii_case("running")
                    || state.eq_ignore_ascii_case("em execução"),
                version,
            })
        })
        .collect()
}

/// Argumentos (sem shell) do `wsl.exe` para um chmod: `-d X -e chmod [-R] 755 -- /caminho`.
pub fn chmod_args(distro: &str, mode: u32, recursive: bool, path: &str) -> Option<Vec<String>> {
    if !valid_distro_name(distro) || !path.starts_with('/') || path.contains('\0') || mode > 0o7777
    {
        return None;
    }
    let mut a = vec!["-d".into(), distro.into(), "-e".into(), "chmod".into()];
    if recursive {
        a.push("-R".into());
    }
    a.push(format!("{mode:o}"));
    a.push("--".into());
    a.push(path.into());
    Some(a)
}

/// A raiz de uma distro vista do Windows (`\\wsl.localhost\<distro>`) e o mapeamento de caminhos Linux.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Wsl {
    pub distro: String,
    root: PathBuf,
}

impl Wsl {
    /// A distro como o Windows a enxerga. Fora do Windows o WSL não existe.
    pub fn for_distro(distro: &str) -> Result<Wsl, SshError> {
        if !valid_distro_name(distro) {
            return Err(SshError::Other("nome de distribuição inválido".into()));
        }
        if !cfg!(windows) {
            return Err(SshError::Other("o WSL só existe no Windows".into()));
        }
        Ok(Wsl {
            distro: distro.into(),
            root: unc_root(distro),
        })
    }

    /// Para testes: uma pasta qualquer faz de raiz da distro.
    #[cfg(test)]
    pub fn with_root(distro: &str, root: &Path) -> Wsl {
        Wsl {
            distro: distro.into(),
            root: root.to_path_buf(),
        }
    }

    /// Caminho Linux (`/home/ana`) → caminho do computador. Recusa `..` que escape da raiz, `\` e NUL.
    pub fn host_path(&self, linux: &str) -> Result<String, SshError> {
        let norm = normalize(linux)?;
        let mut p = self.root.clone();
        for seg in norm.split('/').filter(|s| !s.is_empty()) {
            p.push(seg);
        }
        Ok(p.to_string_lossy().into_owned())
    }

    /// Caminho Linux normalizado (sem `.`, `..` nem barras repetidas).
    pub fn clean(&self, linux: &str) -> Result<String, SshError> {
        normalize(linux)
    }
}

/// `\\wsl.localhost\<distro>` (Windows 11 e 10 recente) ou, se não existir, `\\wsl$\<distro>` (Windows 10 antigo).
/// A escolha fica guardada por distro: checar a cada operação seria um vaivém de rede à toa.
fn unc_root(distro: &str) -> PathBuf {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    static CHOSEN: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();
    let cache = CHOSEN.get_or_init(Default::default);
    if let Some(p) = cache.lock().unwrap_or_else(|e| e.into_inner()).get(distro) {
        return p.clone();
    }
    let modern = PathBuf::from(format!(r"\\wsl.localhost\{distro}"));
    let legacy = PathBuf::from(format!(r"\\wsl$\{distro}"));
    let pick = if modern.exists() || !legacy.exists() {
        modern
    } else {
        legacy
    };
    cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(distro.into(), pick.clone());
    pick
}

fn normalize(linux: &str) -> Result<String, SshError> {
    if !linux.starts_with('/') {
        return Err(SshError::Other(
            "o caminho do WSL deve começar com /".into(),
        ));
    }
    let mut stack: Vec<&str> = Vec::new();
    for seg in linux.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if stack.pop().is_none() {
                    return Err(SshError::Other("caminho fora da raiz do WSL".into()));
                }
            }
            s if s.contains('\\') || s.contains('\0') => {
                return Err(SshError::Other("caminho inválido".into()))
            }
            s => stack.push(s),
        }
    }
    Ok(format!("/{}", stack.join("/")))
}

/// Lê `wsl.exe -l -v` (só no Windows). Sem WSL, desativado ou sem distro, volta `available: false` com o motivo.
pub async fn discover() -> WslInfo {
    #[cfg(not(windows))]
    {
        WslInfo {
            available: false,
            distros: vec![],
            note: Some("o WSL só existe no Windows".into()),
        }
    }
    #[cfg(windows)]
    {
        let run = tokio::task::spawn_blocking(|| {
            use std::os::windows::process::CommandExt;
            std::process::Command::new("wsl.exe")
                .args(["-l", "-v"])
                .creation_flags(0x0800_0000) // sem janela
                .output()
        });
        let out = match tokio::time::timeout(std::time::Duration::from_secs(8), run).await {
            Ok(Ok(Ok(o))) => o,
            Ok(Ok(Err(e))) => {
                return WslInfo {
                    available: false,
                    distros: vec![],
                    note: Some(format!("o WSL não está instalado ou está desativado ({e})")),
                }
            }
            _ => {
                return WslInfo {
                    available: false,
                    distros: vec![],
                    note: Some("o wsl.exe não respondeu a tempo".into()),
                }
            }
        };
        let text = decode_output(&out.stdout);
        let distros = parse_list_verbose(&text);
        let note = if !out.status.success() && distros.is_empty() {
            Some("o WSL não respondeu: confira se ele está ativado no Windows".into())
        } else if distros.is_empty() {
            Some("nenhuma distribuição instalada".into())
        } else {
            None
        };
        WslInfo {
            available: !distros.is_empty(),
            distros,
            note,
        }
    }
}

/// Argumentos do shell de uma distro no terminal local. `--cd ~` abre na pasta pessoal do usuário da distro (como o
/// Windows Terminal), em vez de herdar a pasta do Windows (`/mnt/c/Users/…`).
pub fn shell_args(distro: &str) -> Option<Vec<String>> {
    valid_distro_name(distro).then(|| vec!["-d".into(), distro.into(), "--cd".into(), "~".into()])
}

/// Roda o `chmod` dentro da distro (por ação do usuário). Só no Windows.
pub async fn chmod(distro: &str, mode: u32, recursive: bool, path: &str) -> Result<(), SshError> {
    let args = chmod_args(distro, mode, recursive, path)
        .ok_or_else(|| SshError::Other("permissão ou caminho inválido".into()))?;
    run_wsl(args).await
}

#[cfg(windows)]
async fn run_wsl(args: Vec<String>) -> Result<(), SshError> {
    let out = tokio::task::spawn_blocking(move || {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("wsl.exe")
            .args(&args)
            .creation_flags(0x0800_0000)
            .output()
    })
    .await
    .map_err(|e| SshError::Other(e.to_string()))?
    .map_err(|e| SshError::Other(format!("não foi possível rodar o wsl.exe: {e}")))?;
    if out.status.success() {
        Ok(())
    } else {
        let msg = decode_output(&out.stderr);
        Err(SshError::Other(format!(
            "chmod falhou: {}",
            msg.trim().lines().next().unwrap_or("erro desconhecido")
        )))
    }
}

#[cfg(not(windows))]
async fn run_wsl(_: Vec<String>) -> Result<(), SshError> {
    Err(SshError::Other("o WSL só existe no Windows".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16(s: &str, bom: bool) -> Vec<u8> {
        let mut v = if bom { vec![0xFF, 0xFE] } else { vec![] };
        for u in s.encode_utf16() {
            v.extend(u.to_le_bytes());
        }
        v
    }

    #[test]
    fn decodes_utf16_with_and_without_bom_and_plain_utf8() {
        let t = "  NAME  STATE  VERSION\r\n* Ubuntu  Running  2\r\n";
        assert_eq!(decode_output(&utf16(t, true)), t);
        assert_eq!(decode_output(&utf16(t, false)), t);
        assert_eq!(decode_output(t.as_bytes()), t);
    }

    #[test]
    fn parses_the_verbose_list_in_any_language() {
        let en = "  NAME            STATE           VERSION\r\n* Ubuntu-22.04    Running         2\r\n  Debian          Stopped         2\r\n  docker-desktop  Stopped         2\r\n  Legacy          Stopped         1\r\n";
        let d = parse_list_verbose(en);
        assert_eq!(d.len(), 4);
        assert_eq!(
            d[0],
            Distro {
                name: "Ubuntu-22.04".into(),
                default: true,
                running: true,
                version: Some(2)
            }
        );
        assert!(!d[1].default && !d[1].running);
        assert_eq!(d[3].version, Some(1));
        let pt =
            "  NOME            ESTADO          VERSÃO\r\n* Ubuntu          Running         2\r\n";
        assert_eq!(parse_list_verbose(pt)[0].name, "Ubuntu");
        assert!(parse_list_verbose("").is_empty());
        assert!(parse_list_verbose("  NAME STATE VERSION\r\n").is_empty());
    }

    #[test]
    fn distro_names_are_restricted() {
        for ok in ["Ubuntu", "Ubuntu-22.04", "my_distro", "Pengwin Linux"] {
            assert!(valid_distro_name(ok), "{ok}");
        }
        for bad in [
            "",
            " x",
            "x ",
            "a;b",
            "a\\b",
            "a/b",
            "a\nb",
            &"a".repeat(129),
        ] {
            assert!(!valid_distro_name(bad), "{bad:?}");
        }
        assert_eq!(shell_args("Ubuntu").unwrap(), ["-d", "Ubuntu", "--cd", "~"]);
        assert!(shell_args("a;b").is_none());
    }

    #[test]
    fn linux_paths_map_under_the_distro_root_and_refuse_escapes() {
        let w = Wsl::with_root("Ubuntu", Path::new("/raiz"));
        assert_eq!(w.host_path("/").unwrap(), "/raiz");
        assert_eq!(w.host_path("/home/ana/a b").unwrap(), "/raiz/home/ana/a b");
        assert_eq!(w.host_path("/home/../etc").unwrap(), "/raiz/etc");
        assert!(w.host_path("/../etc").is_err());
        assert!(w.host_path("relativo").is_err());
        assert!(w.host_path(r"/a\b").is_err());
        assert_eq!(w.clean("/a//b/./c/..").unwrap(), "/a/b");
        assert_eq!(w.clean("/").unwrap(), "/");
    }

    #[test]
    fn chmod_is_an_argument_vector_never_a_shell_line() {
        let a = chmod_args("Ubuntu", 0o755, true, "/home/ana/x; rm -rf ~").unwrap();
        assert_eq!(
            a,
            [
                "-d",
                "Ubuntu",
                "-e",
                "chmod",
                "-R",
                "755",
                "--",
                "/home/ana/x; rm -rf ~"
            ]
        );
        assert_eq!(chmod_args("Ubuntu", 0o10000, false, "/x"), None);
        assert_eq!(chmod_args("bad;name", 0o644, false, "/x"), None);
        assert_eq!(chmod_args("Ubuntu", 0o644, false, "x"), None);
        assert_eq!(chmod_args("Ubuntu", 0o644, false, "/x").unwrap()[4], "644");
    }

    #[cfg(not(windows))]
    #[tokio::test]
    async fn outside_windows_there_is_no_wsl() {
        let info = discover().await;
        assert!(!info.available && info.distros.is_empty() && info.note.is_some());
        assert!(Wsl::for_distro("Ubuntu").is_err());
        assert!(chmod("Ubuntu", 0o644, false, "/x").await.is_err());
    }
}
