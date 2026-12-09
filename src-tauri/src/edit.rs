//! Editar um arquivo remoto: baixa para uma pasta temporária privada, o usuário o abre no editor do
//! sistema e, **só quando pedir**, o aplicativo envia o arquivo de volta (avisando se o servidor mudou
//! nesse meio tempo). Nada é executado no servidor; o aplicativo nunca envia sozinho.

use crate::ssh::session::SshError;
use crate::ssh::sftp::{Kind, Sftp};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::SystemTime;

/// Maior arquivo que se edita assim (editores de texto, não bancos de dados).
pub const MAX_EDIT_BYTES: u64 = 5 * 1024 * 1024;

/// Prefixo do erro quando o servidor mudou o arquivo desde que ele foi aberto (a tela pergunta se envia mesmo assim).
pub const REMOTE_CHANGED: &str = "mudou no servidor";

fn err<E: std::fmt::Display>(e: E) -> SshError {
    SshError::Other(e.to_string())
}

/// Extensões que o sistema **executa** ao abrir (um clique em «Editar» num arquivo malicioso rodaria código
/// neste computador). Para essas, o aplicativo recusa abrir.
const RISKY: &[&str] = &[
    "exe", "bat", "cmd", "com", "msi", "msp", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf",
    "wsh", "scr", "lnk", "jar", "reg", "hta", "cpl", "pif", "desktop", "appimage", "app",
    "command", "dll", "scpt", "workflow",
];

pub fn is_risky_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    match lower.rsplit_once('.') {
        Some((_, ext)) => RISKY.contains(&ext),
        None => false,
    }
}

/// Uma edição em andamento.
pub struct EditSession {
    pub sftp_id: String,
    pub name: String,
    pub remote_path: String,
    pub local_path: PathBuf,
    /// Pasta temporária só desta edição (apagada ao fechar).
    pub dir: PathBuf,
    /// Modificação do arquivo no servidor quando foi baixado / enviado pela última vez.
    pub remote_mtime: Option<u64>,
    /// Modificação do arquivo local da última vez que foi baixado / enviado (o que mudar depois é do usuário).
    pub baseline: SystemTime,
}

pub fn temp_root() -> PathBuf {
    std::env::temp_dir().join("ssh-remote-edit")
}

#[cfg(unix)]
fn private(p: &Path, mode: u32) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode))
}
#[cfg(not(unix))]
fn private(_: &Path, _: u32) -> std::io::Result<()> {
    Ok(())
}

/// Cria a pasta temporária de uma edição (acesso só do usuário).
pub fn new_dir() -> std::io::Result<PathBuf> {
    let root = temp_root();
    std::fs::create_dir_all(&root)?;
    private(&root, 0o700)?;
    let dir = root.join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&dir)?;
    private(&dir, 0o700)?;
    Ok(dir)
}

/// Apaga as pastas de edição esquecidas (de execuções anteriores) com mais de `max_age`.
pub fn cleanup_old(max_age: std::time::Duration) {
    let Ok(rd) = std::fs::read_dir(temp_root()) else {
        return;
    };
    for e in rd.flatten() {
        let old = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age > max_age);
        if old {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

fn mtime(p: &Path) -> SystemTime {
    std::fs::metadata(p)
        .and_then(|m| m.modified())
        .unwrap_or(SystemTime::UNIX_EPOCH)
}

/// O arquivo local foi mexido depois do último download/envio?
pub fn local_changed(s: &EditSession) -> bool {
    mtime(&s.local_path) > s.baseline
}

/// Baixa `remote_path` para uma pasta temporária e devolve a edição (o chamador abre o arquivo no editor).
pub async fn prepare(
    sftp: &Sftp,
    sftp_id: &str,
    remote_dir: &str,
    name: &str,
) -> Result<EditSession, SshError> {
    if !crate::ssh::sftp::is_plain_name(name) {
        return Err(err("nome inválido"));
    }
    if is_risky_name(name) {
        return Err(err(
            "por segurança, o aplicativo não abre arquivos executáveis (.exe, .bat, .ps1, .js…) no sistema",
        ));
    }
    let remote_path = crate::ssh::sftp::join(remote_dir, name);
    let (kind, size) = sftp
        .stat(&remote_path)
        .await?
        .ok_or_else(|| err("o arquivo não existe mais"))?;
    if kind != Kind::File {
        return Err(err("só dá para editar arquivos"));
    }
    if size > MAX_EDIT_BYTES {
        return Err(err(format!(
            "o arquivo tem {} MB; o limite para editar é {} MB (baixe-o em vez disso)",
            size / 1024 / 1024,
            MAX_EDIT_BYTES / 1024 / 1024
        )));
    }
    let remote_mtime = sftp
        .modified_and_size(&remote_path)
        .await?
        .and_then(|(m, _)| m);
    let dir = new_dir().map_err(err)?;
    let local_path = dir.join(name);
    let cancel = AtomicBool::new(false);
    if let Err(e) = sftp
        .download(&remote_path, &local_path, false, &cancel, &|_, _| {})
        .await
    {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(e);
    }
    let _ = private(&local_path, 0o600);
    Ok(EditSession {
        sftp_id: sftp_id.to_string(),
        name: name.to_string(),
        remote_path,
        baseline: mtime(&local_path),
        local_path,
        dir,
        remote_mtime,
    })
}

/// Envia o arquivo editado de volta. Sem `force`, recusa se o servidor mudou o arquivo desde o download
/// (para não apagar a mudança de outra pessoa sem o usuário saber).
pub async fn save(sftp: &Sftp, s: &mut EditSession, force: bool) -> Result<(), SshError> {
    let now = sftp.modified_and_size(&s.remote_path).await?;
    if !force && now.map(|(m, _)| m) != Some(s.remote_mtime) {
        return Err(err(format!(
            "o arquivo {REMOTE_CHANGED} desde que foi aberto (ou foi apagado)"
        )));
    }
    let cancel = AtomicBool::new(false);
    sftp.upload(&s.local_path, &s.remote_path, true, &cancel, &|_, _| {})
        .await?;
    s.remote_mtime = sftp
        .modified_and_size(&s.remote_path)
        .await?
        .and_then(|(m, _)| m);
    s.baseline = mtime(&s.local_path);
    Ok(())
}

/// Apaga a pasta temporária da edição.
pub fn discard(s: &EditSession) {
    let _ = std::fs::remove_dir_all(&s.dir);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn executable_types_are_refused_but_text_and_extensionless_files_are_fine() {
        for n in [
            "a.exe",
            "B.BAT",
            "x.ps1",
            "run.JS",
            "app.AppImage",
            "k.desktop",
            "m.msi",
            "s.scpt",
        ] {
            assert!(is_risky_name(n), "{n}");
        }
        for n in [
            "notas.txt",
            "nginx.conf",
            "Makefile",
            "deploy.sh",
            ".bashrc",
            "a.json",
            "exe",
            "x.exe.txt",
            "a.py",
        ] {
            assert!(!is_risky_name(n), "{n}");
        }
    }

    #[test]
    fn temp_dir_is_new_each_time_and_private() {
        let a = new_dir().unwrap();
        let b = new_dir().unwrap();
        assert_ne!(a, b);
        assert!(a.starts_with(temp_root()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&a).unwrap().permissions().mode() & 0o777,
                0o700
            );
        }
        let _ = std::fs::remove_dir_all(a);
        let _ = std::fs::remove_dir_all(b);
    }

    #[test]
    fn local_change_is_noticed_only_after_the_baseline() {
        let dir = new_dir().unwrap();
        let p = dir.join("f.txt");
        std::fs::write(&p, "um").unwrap();
        let mut s = EditSession {
            sftp_id: "x".into(),
            name: "f.txt".into(),
            remote_path: "/f.txt".into(),
            local_path: p.clone(),
            dir: dir.clone(),
            remote_mtime: None,
            baseline: mtime(&p),
        };
        assert!(!local_changed(&s));
        std::thread::sleep(std::time::Duration::from_millis(30));
        std::fs::write(&p, "dois").unwrap();
        assert!(local_changed(&s));
        s.baseline = mtime(&p);
        assert!(!local_changed(&s));
        discard(&s);
        assert!(!dir.exists());
    }

    #[test]
    fn cleanup_keeps_recent_folders() {
        let d = new_dir().unwrap();
        cleanup_old(std::time::Duration::from_secs(3600));
        assert!(d.exists());
        let _ = std::fs::remove_dir_all(d);
    }
}
