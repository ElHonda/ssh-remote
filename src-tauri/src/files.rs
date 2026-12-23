//! Arquivos de duas origens (este computador ou um servidor por SFTP) e cópia entre elas.
//!
//! Serve à visão em dois painéis: listar, criar pasta, renomear, apagar e **copiar** arquivos e pastas
//! de qualquer origem para qualquer outra (local → servidor, servidor → local e servidor → servidor,
//! passando pelo aplicativo, sem arquivo temporário). Tudo por ação explícita do usuário; nada é
//! executado nos servidores além do subsistema SFTP.

use crate::ssh::session::SshError;
use crate::ssh::sftp::{is_plain_name, join, Entry, Kind, Sftp};
use crate::wsl::Wsl;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

const CHUNK: usize = 64 * 1024;
const MAX_DEPTH: usize = 64;

fn err<E: std::fmt::Display>(e: E) -> SshError {
    SshError::Other(e.to_string())
}

type Fut<'a, T> = Pin<Box<dyn std::future::Future<Output = Result<T, SshError>> + Send + 'a>>;

/// De onde vêm os arquivos de um painel.
#[derive(Clone)]
pub enum Endpoint {
    Local,
    Remote(Arc<Sftp>),
    /// Uma distribuição do WSL deste computador: caminhos Linux na interface, UNC (`\\wsl.localhost\…`) por baixo.
    Wsl(Wsl),
}

/// O que fazer quando o destino já existe.
#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Existing {
    /// Para com o erro «já existe» (o frontend pergunta ao usuário).
    Fail,
    Overwrite,
    /// Pula o que já existe (e segue com o resto).
    Skip,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct CopyProgress {
    pub done: u64,
    pub total: u64,
    pub files_done: u64,
    pub files_total: u64,
    /// Arquivo sendo copiado agora.
    pub current: String,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct CopySummary {
    pub files: u64,
    pub bytes: u64,
    pub skipped: u64,
}

fn modified(m: &std::fs::Metadata) -> Option<u64> {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
}

#[cfg(unix)]
fn mode_of(m: &std::fs::Metadata) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(m.permissions().mode() & 0o7777)
}
#[cfg(not(unix))]
fn mode_of(_: &std::fs::Metadata) -> Option<u32> {
    None
}

fn kind_of(m: &std::fs::Metadata) -> Kind {
    if m.is_dir() {
        Kind::Dir
    } else if m.is_file() {
        Kind::File
    } else {
        Kind::Other
    }
}

/// Unidades do computador (Windows: C:\, D:\…; nos demais, só "/").
fn local_roots() -> Vec<Entry> {
    #[cfg(windows)]
    {
        ('A'..='Z')
            .map(|c| format!("{c}:\\"))
            .filter(|p| Path::new(p).exists())
            .map(|p| Entry {
                name: p.clone(),
                path: p,
                kind: Kind::Dir,
                symlink: false,
                size: 0,
                modified: None,
                mode: None,
            })
            .collect()
    }
    #[cfg(not(windows))]
    {
        vec![Entry {
            name: "/".into(),
            path: "/".into(),
            kind: Kind::Dir,
            symlink: false,
            size: 0,
            modified: None,
            mode: None,
        }]
    }
}

/// Nome (último componente) de um caminho da origem.
fn base_name(ep: &Endpoint, path: &str) -> String {
    match ep {
        Endpoint::Local => Path::new(path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        Endpoint::Remote(_) | Endpoint::Wsl(_) => path
            .trim_end_matches('/')
            .rsplit('/')
            .next()
            .unwrap_or("")
            .to_string(),
    }
}

#[cfg(unix)]
async fn chmod_local(path: &str, mode: u32, recursive: bool) -> Result<(), SshError> {
    use std::os::unix::fs::PermissionsExt;
    fn walk(p: &Path, mode: u32, recursive: bool, depth: usize) -> std::io::Result<()> {
        let m = std::fs::symlink_metadata(p)?;
        if m.file_type().is_symlink() {
            return Ok(());
        }
        std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode))?;
        if recursive && m.is_dir() {
            if depth > 64 {
                return Err(std::io::Error::other("pasta muito profunda"));
            }
            for e in std::fs::read_dir(p)? {
                walk(&e?.path(), mode, true, depth + 1)?;
            }
        }
        Ok(())
    }
    let path = path.to_string();
    tokio::task::spawn_blocking(move || walk(Path::new(&path), mode, recursive, 0))
        .await
        .map_err(err)?
        .map_err(err)
}

#[cfg(not(unix))]
async fn chmod_local(_: &str, _: u32, _: bool) -> Result<(), SshError> {
    Err(err(
        "este computador (Windows) não usa permissões rwx: só dá para alterar as de um servidor",
    ))
}

impl Endpoint {
    pub fn join(&self, dir: &str, name: &str) -> String {
        match self {
            Endpoint::Local => PathBuf::from(dir).join(name).to_string_lossy().into_owned(),
            Endpoint::Remote(_) | Endpoint::Wsl(_) => join(dir, name),
        }
    }

    fn same_as(&self, other: &Endpoint) -> bool {
        match (self, other) {
            (Endpoint::Local, Endpoint::Local) => true,
            (Endpoint::Remote(a), Endpoint::Remote(b)) => Arc::ptr_eq(a, b),
            (Endpoint::Wsl(a), Endpoint::Wsl(b)) => a.distro == b.distro,
            _ => false,
        }
    }

    pub async fn home(&self) -> Result<String, SshError> {
        match self {
            Endpoint::Local => dirs::home_dir()
                .map(|p| p.to_string_lossy().into_owned())
                .ok_or_else(|| err("pasta pessoal não encontrada")),
            Endpoint::Remote(s) => s.home().await,
            Endpoint::Wsl(w) => {
                // A pasta pessoal da distro: a única em /home (o caso comum); senão, a raiz.
                let mut only: Option<String> = None;
                if let Ok(mut rd) = tokio::fs::read_dir(w.host_path("/home")?).await {
                    while let Ok(Some(e)) = rd.next_entry().await {
                        if !e.file_type().await.is_ok_and(|t| t.is_dir()) {
                            continue;
                        }
                        let n = e.file_name().to_string_lossy().into_owned();
                        if only.is_some() || !is_plain_name(&n) {
                            return Ok("/".into());
                        }
                        only = Some(n);
                    }
                }
                Ok(only.map_or_else(|| "/".into(), |n| format!("/home/{n}")))
            }
        }
    }

    pub async fn resolve(&self, path: &str) -> Result<String, SshError> {
        match self {
            Endpoint::Local => {
                if path.is_empty() {
                    return Ok(String::new()); // a lista de unidades
                }
                let p = tokio::fs::canonicalize(path).await.map_err(err)?;
                let s = p.to_string_lossy().into_owned();
                // O Windows devolve caminhos «\\?\C:\…»: tira o prefixo para ficar legível.
                Ok(s.strip_prefix(r"\\?\").map(str::to_string).unwrap_or(s))
            }
            Endpoint::Remote(s) => s.resolve(path).await,
            Endpoint::Wsl(w) => {
                let clean = w.clean(path)?;
                match Endpoint::Local.stat(&w.host_path(&clean)?).await? {
                    Some(_) => Ok(clean),
                    None => Err(err(format!("não existe: {clean}"))),
                }
            }
        }
    }

    pub async fn list(&self, dir: &str) -> Result<Vec<Entry>, SshError> {
        match self {
            Endpoint::Remote(s) => s.list(dir).await,
            Endpoint::Wsl(w) => {
                let clean = w.clean(dir)?;
                let mut list = Box::pin(Endpoint::Local.list(&w.host_path(&clean)?)).await?;
                for e in &mut list {
                    e.path = join(&clean, &e.name); // volta ao caminho Linux
                    e.mode = None; // o UNC não mostra as permissões rwx
                }
                Ok(list)
            }
            Endpoint::Local => {
                if dir.is_empty() {
                    return Ok(local_roots());
                }
                let mut rd = tokio::fs::read_dir(dir).await.map_err(err)?;
                let mut out = Vec::new();
                while let Some(e) = rd.next_entry().await.map_err(err)? {
                    let name = e.file_name().to_string_lossy().into_owned();
                    if !is_plain_name(&name) {
                        continue;
                    }
                    let path = self.join(dir, &name);
                    let Ok(lm) = e.metadata().await else { continue };
                    let symlink = lm.file_type().is_symlink();
                    let m = if symlink {
                        tokio::fs::metadata(&path).await.unwrap_or(lm.clone())
                    } else {
                        lm.clone()
                    };
                    out.push(Entry {
                        name,
                        path,
                        kind: if symlink && !m.is_dir() && !m.is_file() {
                            Kind::Other
                        } else {
                            kind_of(&m)
                        },
                        symlink,
                        size: m.len(),
                        modified: modified(&m),
                        mode: mode_of(&m),
                    });
                }
                out.sort_by(|a, b| {
                    (a.kind != Kind::Dir)
                        .cmp(&(b.kind != Kind::Dir))
                        .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
                });
                Ok(out)
            }
        }
    }

    pub async fn mkdir(&self, path: &str) -> Result<(), SshError> {
        match self {
            Endpoint::Local => tokio::fs::create_dir(path).await.map_err(err),
            Endpoint::Remote(s) => s.mkdir(path).await,
            Endpoint::Wsl(w) => tokio::fs::create_dir(w.host_path(path)?).await.map_err(err),
        }
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), SshError> {
        match self {
            Endpoint::Local => {
                if tokio::fs::symlink_metadata(to).await.is_ok() {
                    return Err(err(format!("já existe: {to}")));
                }
                tokio::fs::rename(from, to).await.map_err(err)
            }
            Endpoint::Remote(s) => s.rename(from, to).await,
            Endpoint::Wsl(w) => {
                // Mesma regra do disco local: nunca sobrescreve em silêncio.
                if tokio::fs::symlink_metadata(w.host_path(to)?).await.is_ok() {
                    return Err(err(format!("já existe: {to}")));
                }
                tokio::fs::rename(w.host_path(from)?, w.host_path(to)?)
                    .await
                    .map_err(err)
            }
        }
    }

    /// Move `from` para `to` **na mesma origem** (renomear para outra pasta). Se o destino já existe, recusa;
    /// com `overwrite` apaga o destino antes (o chamador já perguntou ao usuário). Nunca move uma pasta para
    /// dentro dela mesma.
    pub async fn move_item(&self, from: &str, to: &str, overwrite: bool) -> Result<(), SshError> {
        let inside = match self {
            Endpoint::Local => Path::new(to).starts_with(from),
            Endpoint::Remote(_) | Endpoint::Wsl(_) => {
                to == from || to.starts_with(&format!("{}/", from.trim_end_matches('/')))
            }
        };
        if inside {
            return Err(err("não dá para mover um item para dentro dele mesmo"));
        }
        let exists = match self {
            Endpoint::Local => tokio::fs::symlink_metadata(to).await.is_ok(),
            Endpoint::Remote(s) => s.stat(to).await?.is_some(),
            Endpoint::Wsl(w) => tokio::fs::symlink_metadata(w.host_path(to)?).await.is_ok(),
        };
        if exists {
            if !overwrite {
                return Err(err(format!("já existe: {to}")));
            }
            self.remove(to, true).await?;
        }
        match self {
            Endpoint::Local => tokio::fs::rename(from, to).await.map_err(|e| {
                err(format!(
                    "não foi possível mover ({e}). Entre discos diferentes, copie e depois apague"
                ))
            }),
            Endpoint::Remote(s) => s.rename(from, to).await,
            Endpoint::Wsl(w) => tokio::fs::rename(w.host_path(from)?, w.host_path(to)?)
                .await
                .map_err(err),
        }
    }

    /// Troca as permissões (`mode` com os bits `rwx`, p. ex. 0o644). Só existe em sistemas Unix (no Windows
    /// local não há permissões desse tipo).
    pub async fn chmod(&self, path: &str, mode: u32, recursive: bool) -> Result<(), SshError> {
        match self {
            Endpoint::Remote(s) => s.chmod(path, mode, recursive).await,
            Endpoint::Local => chmod_local(path, mode & 0o7777, recursive).await,
            // Pelo UNC o Windows só vê «somente leitura»: o chmod roda dentro da distro (a pedido do usuário).
            Endpoint::Wsl(w) => {
                crate::wsl::chmod(&w.distro, mode & 0o7777, recursive, &w.clean(path)?).await
            }
        }
    }

    /// Apaga um arquivo/link ou uma pasta (`recursive`: com tudo dentro). Nunca apaga uma raiz.
    pub async fn remove(&self, path: &str, recursive: bool) -> Result<(), SshError> {
        match self {
            Endpoint::Remote(s) => s.remove(path, recursive).await,
            Endpoint::Wsl(w) => {
                if w.clean(path)? == "/" {
                    return Err(err("recuso apagar a raiz da distribuição"));
                }
                Box::pin(Endpoint::Local.remove(&w.host_path(path)?, recursive)).await
            }
            Endpoint::Local => {
                let p = Path::new(path);
                if p.parent().is_none() || path.is_empty() {
                    return Err(err("recuso apagar a raiz do disco"));
                }
                let m = tokio::fs::symlink_metadata(p).await.map_err(err)?;
                if !m.is_dir() {
                    tokio::fs::remove_file(p).await.map_err(err)
                } else if recursive {
                    tokio::fs::remove_dir_all(p).await.map_err(err)
                } else {
                    tokio::fs::remove_dir(p).await.map_err(err)
                }
            }
        }
    }

    /// Tipo e tamanho (seguindo links); `None` se não existe.
    async fn stat(&self, path: &str) -> Result<Option<(Kind, u64)>, SshError> {
        match self {
            Endpoint::Remote(s) => s.stat(path).await,
            Endpoint::Wsl(w) => Box::pin(Endpoint::Local.stat(&w.host_path(path)?)).await,
            Endpoint::Local => match tokio::fs::metadata(path).await {
                Ok(m) => Ok(Some((kind_of(&m), m.len()))),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(e) => Err(err(e)),
            },
        }
    }

    async fn open_read(&self, path: &str) -> Result<Box<dyn AsyncRead + Unpin + Send>, SshError> {
        match self {
            Endpoint::Local => Ok(Box::new(tokio::fs::File::open(path).await.map_err(err)?)),
            Endpoint::Remote(s) => Ok(Box::new(s.open_read(path).await?)),
            Endpoint::Wsl(w) => Ok(Box::new(
                tokio::fs::File::open(w.host_path(path)?)
                    .await
                    .map_err(err)?,
            )),
        }
    }

    async fn open_write(
        &self,
        path: &str,
        overwrite: bool,
    ) -> Result<Box<dyn AsyncWrite + Unpin + Send>, SshError> {
        match self {
            Endpoint::Local => {
                let mut o = tokio::fs::OpenOptions::new();
                o.write(true);
                if overwrite {
                    o.create(true).truncate(true);
                } else {
                    o.create_new(true);
                }
                Ok(Box::new(o.open(path).await.map_err(|e| {
                    err(format!("não foi possível criar {path}: {e}"))
                })?))
            }
            Endpoint::Remote(s) => Ok(Box::new(s.open_write(path, overwrite).await?)),
            Endpoint::Wsl(w) => {
                Box::pin(Endpoint::Local.open_write(&w.host_path(path)?, overwrite)).await
            }
        }
    }

    async fn remove_file(&self, path: &str) -> Result<(), SshError> {
        match self {
            Endpoint::Local => tokio::fs::remove_file(path).await.map_err(err),
            Endpoint::Remote(s) => s.remove_file(path).await,
            Endpoint::Wsl(w) => tokio::fs::remove_file(w.host_path(path)?)
                .await
                .map_err(err),
        }
    }
}

struct Ctx<'a> {
    src: &'a Endpoint,
    dst: &'a Endpoint,
    existing: Existing,
    cancel: &'a AtomicBool,
    progress: &'a (dyn Fn(CopyProgress) + Send + Sync),
    state: std::sync::Mutex<CopyProgress>,
    summary: std::sync::Mutex<CopySummary>,
}

impl Ctx<'_> {
    fn check_cancel(&self) -> Result<(), SshError> {
        if self.cancel.load(Ordering::Relaxed) {
            Err(err("cancelado"))
        } else {
            Ok(())
        }
    }

    fn emit(&self) {
        (self.progress)(self.state.lock().unwrap().clone());
    }
}

/// Soma o que será copiado (arquivos e bytes) sem seguir links para pastas (evita laços).
fn scan<'a>(
    ep: &'a Endpoint,
    path: &'a str,
    depth: usize,
    cancel: &'a AtomicBool,
) -> Fut<'a, (u64, u64)> {
    Box::pin(async move {
        if cancel.load(Ordering::Relaxed) {
            return Err(err("cancelado"));
        }
        if depth > MAX_DEPTH {
            return Err(err("pasta muito profunda"));
        }
        let Some((kind, size)) = ep.stat(path).await? else {
            return Err(err(format!("não existe: {path}")));
        };
        if kind != Kind::Dir {
            return Ok((1, size));
        }
        let (mut files, mut bytes) = (0, 0);
        for e in ep.list(path).await? {
            if e.kind == Kind::Dir && e.symlink {
                continue;
            }
            let (f, b) = scan(ep, &e.path, depth + 1, cancel).await?;
            files += f;
            bytes += b;
        }
        Ok((files, bytes))
    })
}

async fn copy_file(ctx: &Ctx<'_>, from: &str, to: &str, name: &str) -> Result<(), SshError> {
    ctx.check_cancel()?;
    let overwrite = match ctx.dst.stat(to).await? {
        None => false,
        Some(_) => match ctx.existing {
            Existing::Fail => return Err(err(format!("já existe: {to}"))),
            Existing::Skip => {
                let size = ctx.src.stat(from).await?.map(|s| s.1).unwrap_or(0);
                {
                    let mut st = ctx.state.lock().unwrap();
                    st.done += size;
                    st.files_done += 1;
                }
                ctx.summary.lock().unwrap().skipped += 1;
                ctx.emit();
                return Ok(());
            }
            Existing::Overwrite => true,
        },
    };
    ctx.state.lock().unwrap().current = name.to_string();
    let mut src = ctx.src.open_read(from).await?;
    let mut dst = ctx.dst.open_write(to, overwrite).await?;
    let mut buf = vec![0u8; CHUNK];
    let mut copied = 0u64;
    let result: Result<(), SshError> = async {
        loop {
            ctx.check_cancel()?;
            let n = src.read(&mut buf).await.map_err(err)?;
            if n == 0 {
                break;
            }
            dst.write_all(&buf[..n]).await.map_err(err)?;
            copied += n as u64;
            ctx.state.lock().unwrap().done += n as u64;
            ctx.emit();
        }
        dst.flush().await.map_err(err)?;
        dst.shutdown().await.map_err(err)
    }
    .await;
    drop(dst);
    if let Err(e) = result {
        let _ = ctx.dst.remove_file(to).await; // nunca deixa o arquivo pela metade
        return Err(e);
    }
    ctx.state.lock().unwrap().files_done += 1;
    let mut s = ctx.summary.lock().unwrap();
    s.files += 1;
    s.bytes += copied;
    drop(s);
    ctx.emit();
    Ok(())
}

fn copy_tree<'a>(
    ctx: &'a Ctx<'a>,
    from: &'a str,
    to: &'a str,
    name: &'a str,
    depth: usize,
) -> Fut<'a, ()> {
    Box::pin(async move {
        ctx.check_cancel()?;
        if depth > MAX_DEPTH {
            return Err(err("pasta muito profunda"));
        }
        let Some((kind, _)) = ctx.src.stat(from).await? else {
            return Err(err(format!("não existe: {from}")));
        };
        if kind != Kind::Dir {
            return copy_file(ctx, from, to, name).await;
        }
        match ctx.dst.stat(to).await? {
            None => ctx.dst.mkdir(to).await?,
            Some((Kind::Dir, _)) => {} // junta com a pasta que já existe
            Some(_) => return Err(err(format!("já existe um arquivo com esse nome: {to}"))),
        }
        for e in ctx.src.list(from).await? {
            if e.kind == Kind::Dir && e.symlink {
                continue; // não segue links para pastas
            }
            let child_to = ctx.dst.join(to, &e.name);
            copy_tree(ctx, &e.path, &child_to, &e.name, depth + 1).await?;
        }
        Ok(())
    })
}

/// Copia `src_path` (arquivo ou pasta) de `src` para dentro de `dst_dir` em `dst`, mantendo o nome.
pub async fn copy_item(
    src: &Endpoint,
    src_path: &str,
    dst: &Endpoint,
    dst_dir: &str,
    existing: Existing,
    cancel: &AtomicBool,
    progress: &(dyn Fn(CopyProgress) + Send + Sync),
) -> Result<CopySummary, SshError> {
    let name = base_name(src, src_path);
    if !is_plain_name(&name) {
        return Err(err("origem inválida"));
    }
    let to = dst.join(dst_dir, &name);
    // Copiar uma pasta para dentro dela mesma não termina nunca.
    if src.same_as(dst) {
        let (a, b) = (src_path.trim_end_matches(['/', '\\']), to.as_str());
        if a == b {
            return Err(err("origem e destino são o mesmo item"));
        }
        if b.starts_with(&format!("{a}/")) || b.starts_with(&format!("{a}\\")) {
            return Err(err("o destino está dentro da própria pasta de origem"));
        }
    }
    let (files_total, total) = scan(src, src_path, 0, cancel).await?;
    let ctx = Ctx {
        src,
        dst,
        existing,
        cancel,
        progress,
        state: std::sync::Mutex::new(CopyProgress {
            total,
            files_total,
            ..Default::default()
        }),
        summary: std::sync::Mutex::new(CopySummary::default()),
    };
    ctx.emit();
    copy_tree(&ctx, src_path, &to, &name, 0).await?;
    let s = ctx.summary.lock().unwrap().clone();
    Ok(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("sshr-files-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    fn noop(_: CopyProgress) {}
    fn s(p: &Path) -> String {
        p.to_string_lossy().into_owned()
    }

    #[tokio::test]
    async fn local_list_sorts_dirs_first_and_reports_sizes() {
        let d = tmp("list");
        std::fs::create_dir(d.join("Zdir")).unwrap();
        std::fs::write(d.join("b.txt"), b"12345").unwrap();
        std::fs::write(d.join("A.txt"), b"1").unwrap();
        let l = Endpoint::Local.list(&s(&d)).await.unwrap();
        let v: Vec<_> = l
            .iter()
            .map(|e| (e.name.as_str(), e.kind, e.size))
            .collect();
        assert_eq!(
            v,
            [
                ("Zdir", Kind::Dir, v[0].2),
                ("A.txt", Kind::File, 1),
                ("b.txt", Kind::File, 5)
            ]
        );
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[tokio::test]
    async fn local_copy_folder_policies_and_guards() {
        let d = tmp("copy");
        std::fs::create_dir_all(d.join("src/sub")).unwrap();
        std::fs::write(d.join("src/a.txt"), b"a").unwrap();
        std::fs::write(d.join("src/sub/b.txt"), b"bb").unwrap();
        std::fs::create_dir(d.join("dst")).unwrap();
        let no = AtomicBool::new(false);
        let l = Endpoint::Local;
        let (src, dst) = (s(&d.join("src")), s(&d.join("dst")));

        let r = copy_item(&l, &src, &l, &dst, Existing::Fail, &no, &noop)
            .await
            .unwrap();
        assert_eq!((r.files, r.bytes), (2, 3));
        assert_eq!(std::fs::read(d.join("dst/src/sub/b.txt")).unwrap(), b"bb");
        // de novo: Fail recusa e não mexe; Skip pula; Overwrite refaz
        std::fs::write(d.join("dst/src/a.txt"), b"alterado").unwrap();
        let e = copy_item(&l, &src, &l, &dst, Existing::Fail, &no, &noop)
            .await
            .unwrap_err();
        assert!(e.to_string().starts_with("já existe"));
        let r = copy_item(&l, &src, &l, &dst, Existing::Skip, &no, &noop)
            .await
            .unwrap();
        assert_eq!((r.files, r.skipped), (0, 2));
        assert_eq!(std::fs::read(d.join("dst/src/a.txt")).unwrap(), b"alterado");
        let r = copy_item(&l, &src, &l, &dst, Existing::Overwrite, &no, &noop)
            .await
            .unwrap();
        assert_eq!((r.files, r.skipped), (2, 0));
        assert_eq!(std::fs::read(d.join("dst/src/a.txt")).unwrap(), b"a");
        // guardas
        let e = copy_item(
            &l,
            &src,
            &l,
            &s(&d.join("src/sub")),
            Existing::Overwrite,
            &no,
            &noop,
        )
        .await
        .unwrap_err();
        assert!(e.to_string().contains("dentro da própria"));
        let e = copy_item(&l, &src, &l, &s(&d), Existing::Overwrite, &no, &noop)
            .await
            .unwrap_err();
        assert!(e.to_string().contains("mesmo item"));
        // um arquivo no lugar da pasta de destino não é engolido
        std::fs::remove_dir_all(d.join("dst/src")).unwrap();
        std::fs::write(d.join("dst/src"), b"arquivo").unwrap();
        assert!(
            copy_item(&l, &src, &l, &dst, Existing::Overwrite, &no, &noop)
                .await
                .is_err()
        );
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[tokio::test]
    async fn local_cancel_stops_before_copying_anything() {
        let d = tmp("cancel");
        std::fs::write(d.join("a.txt"), b"a").unwrap();
        std::fs::create_dir(d.join("out")).unwrap();
        let yes = AtomicBool::new(true);
        let e = copy_item(
            &Endpoint::Local,
            &s(&d.join("a.txt")),
            &Endpoint::Local,
            &s(&d.join("out")),
            Existing::Fail,
            &yes,
            &noop,
        )
        .await
        .unwrap_err();
        assert_eq!(e.to_string(), "cancelado");
        assert!(!d.join("out/a.txt").exists());
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[tokio::test]
    async fn local_remove_and_rename_are_careful() {
        let d = tmp("rm");
        std::fs::create_dir_all(d.join("p/q")).unwrap();
        std::fs::write(d.join("x"), b"x").unwrap();
        let l = Endpoint::Local;
        assert!(l.remove(&s(&d.join("p")), false).await.is_err());
        l.remove(&s(&d.join("p")), true).await.unwrap();
        assert!(l.remove("/", true).await.is_err());
        assert!(l.remove("", true).await.is_err());
        std::fs::write(d.join("y"), b"y").unwrap();
        assert!(l.rename(&s(&d.join("x")), &s(&d.join("y"))).await.is_err()); // não sobrescreve
        l.rename(&s(&d.join("x")), &s(&d.join("z"))).await.unwrap();
        assert!(d.join("z").exists() && !d.join("x").exists());
        std::fs::remove_dir_all(&d).unwrap();
    }

    // ---- WSL: a pasta qualquer faz de raiz da distro; a interface só vê caminhos Linux ----

    fn wsl_root(name: &str) -> (PathBuf, Endpoint) {
        let root = tmp(name);
        std::fs::create_dir_all(root.join("home/ana/docs")).unwrap();
        std::fs::write(root.join("home/ana/a.txt"), b"ola").unwrap();
        let ep = Endpoint::Wsl(Wsl::with_root("Ubuntu", &root));
        (root, ep)
    }

    #[tokio::test]
    async fn wsl_home_is_the_only_user_and_list_shows_linux_paths_without_modes() {
        let (root, ep) = wsl_root("wsl-list");
        assert_eq!(ep.home().await.unwrap(), "/home/ana");
        let l = ep.list("/home/ana").await.unwrap();
        assert_eq!(
            l.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(),
            ["docs", "a.txt"]
        );
        assert_eq!(l[0].path, "/home/ana/docs");
        assert_eq!(l[1].path, "/home/ana/a.txt");
        assert!(l.iter().all(|e| e.mode.is_none()));
        assert_eq!(l[1].size, 3);
        // dois usuários: não adivinha, vai para a raiz
        std::fs::create_dir_all(root.join("home/bia")).unwrap();
        assert_eq!(ep.home().await.unwrap(), "/");
        assert_eq!(
            ep.resolve("/home/./ana/../ana/docs/").await.unwrap(),
            "/home/ana/docs"
        );
        assert!(ep.resolve("/nao/existe").await.is_err());
        assert!(ep.resolve("/../fora").await.is_err());
        assert!(ep.list("relativo").await.is_err());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn wsl_mkdir_rename_move_and_remove_stay_inside_the_distro() {
        let (root, ep) = wsl_root("wsl-ops");
        ep.mkdir("/home/ana/novo").await.unwrap();
        assert!(root.join("home/ana/novo").is_dir());
        ep.rename("/home/ana/a.txt", "/home/ana/b.txt")
            .await
            .unwrap();
        assert!(root.join("home/ana/b.txt").is_file());
        assert!(
            ep.rename("/home/ana/b.txt", "/home/ana/docs")
                .await
                .is_err()
                || root.join("home/ana/docs").is_dir()
        );
        ep.move_item("/home/ana/b.txt", "/home/ana/docs/b.txt", false)
            .await
            .unwrap();
        assert!(root.join("home/ana/docs/b.txt").is_file());
        assert!(ep
            .move_item("/home/ana/docs", "/home/ana/docs/dentro", false)
            .await
            .is_err());
        ep.remove("/home/ana/docs", true).await.unwrap();
        assert!(!root.join("home/ana/docs").exists());
        assert!(ep.remove("/", true).await.is_err());
        assert!(ep.remove("/../fora", true).await.is_err());
        assert!(root.join("home").exists());
        let _ = std::fs::remove_dir_all(root);
    }

    #[tokio::test]
    async fn wsl_copies_to_and_from_this_computer_and_refuses_copying_into_itself() {
        let (root, ep) = wsl_root("wsl-copy");
        let host = tmp("wsl-copy-host");
        let cancel = AtomicBool::new(false);
        // distro → este computador
        let sum = copy_item(
            &ep,
            "/home/ana",
            &Endpoint::Local,
            &s(&host),
            Existing::Fail,
            &cancel,
            &noop,
        )
        .await
        .unwrap();
        assert_eq!(sum.files, 1);
        assert_eq!(std::fs::read(host.join("ana/a.txt")).unwrap(), b"ola");
        // este computador → distro
        std::fs::write(host.join("novo.txt"), b"xyz").unwrap();
        copy_item(
            &Endpoint::Local,
            &s(&host.join("novo.txt")),
            &ep,
            "/home/ana/docs",
            Existing::Fail,
            &cancel,
            &noop,
        )
        .await
        .unwrap();
        assert_eq!(
            std::fs::read(root.join("home/ana/docs/novo.txt")).unwrap(),
            b"xyz"
        );
        // dentro de si mesma
        assert!(copy_item(
            &ep,
            "/home/ana",
            &ep,
            "/home/ana/docs",
            Existing::Fail,
            &cancel,
            &noop
        )
        .await
        .is_err());
        let _ = std::fs::remove_dir_all(root);
        let _ = std::fs::remove_dir_all(host);
    }

    #[tokio::test]
    async fn wsl_chmod_needs_wsl_and_a_valid_path() {
        let (root, ep) = wsl_root("wsl-chmod");
        // fora do Windows não há wsl.exe: erro claro, nunca um chmod no disco do host
        #[cfg(not(windows))]
        assert!(ep.chmod("/home/ana/a.txt", 0o600, false).await.is_err());
        assert!(ep.chmod("relativo", 0o600, false).await.is_err());
        let _ = std::fs::remove_dir_all(root);
    }
}
