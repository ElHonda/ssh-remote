//! SFTP sobre a mesma autenticação das sessões (senha, chave, agente, interativa, jump host).
//!
//! Tudo aqui acontece **por ação explícita do usuário** (abrir pasta, baixar, enviar, criar pasta,
//! renomear, apagar). Nada é executado em segredo e o app nunca roda comandos no host: só o
//! subsistema SFTP. Apagar e sobrescrever são decididos (e confirmados) pelo frontend.

use super::session::{connect_and_auth, Connected, SshError, Target};
use russh_sftp::client::fs::Metadata;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{FileType, OpenFlags};
use serde::Serialize;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const CHUNK: usize = 64 * 1024;
/// Profundidade máxima ao apagar uma pasta com tudo dentro (proteção contra laços).
const MAX_DEPTH: usize = 64;

fn err<E: std::fmt::Display>(e: E) -> SshError {
    SshError::Other(e.to_string())
}

/// Tipo de um item remoto, como a tela o mostra (link simbólico já resolvido para o destino).
#[derive(Serialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Dir,
    File,
    Other,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub kind: Kind,
    /// É um link simbólico (o `kind` é o do destino)?
    pub symlink: bool,
    pub size: u64,
    /// Última modificação, em segundos desde 1970.
    pub modified: Option<u64>,
    /// Permissões (bits `rwx`), p. ex. 0o644.
    pub mode: Option<u32>,
}

/// Junta um caminho remoto (sempre com `/`) e um nome.
pub fn join(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// O nome é um único componente seguro (sem `/`, sem `.` e `..`)? Nomes vindos do servidor ou da
/// tela nunca devem escapar da pasta onde são usados.
pub fn is_plain_name(name: &str) -> bool {
    !name.is_empty() && name != "." && name != ".." && !name.contains('/') && !name.contains('\0')
}

fn kind_of(t: FileType) -> Kind {
    match t {
        FileType::Dir => Kind::Dir,
        FileType::File => Kind::File,
        _ => Kind::Other,
    }
}

fn modified(m: &Metadata) -> Option<u64> {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
}

/// Uma sessão SFTP aberta. `_conn` mantém viva a conexão (e os saltos).
pub struct Sftp {
    sftp: SftpSession,
    _conn: Connected,
}

impl Sftp {
    pub async fn open(target: &Target) -> Result<Self, SshError> {
        let conn = connect_and_auth(target).await?;
        let channel = conn.session.channel_open_session().await.map_err(err)?;
        channel
            .request_subsystem(true, "sftp")
            .await
            .map_err(|_| SshError::Other("o servidor não oferece SFTP".into()))?;
        let sftp = SftpSession::new(channel.into_stream())
            .await
            .map_err(|_| SshError::Other("o servidor recusou o subsistema SFTP".into()))?;
        Ok(Self { sftp, _conn: conn })
    }

    /// Pasta inicial do usuário no servidor.
    pub async fn home(&self) -> Result<String, SshError> {
        self.sftp.canonicalize(".").await.map_err(err)
    }

    /// Caminho absoluto e sem `.`/`..` (o servidor resolve).
    pub async fn resolve(&self, path: &str) -> Result<String, SshError> {
        self.sftp.canonicalize(path).await.map_err(err)
    }

    /// Conteúdo de uma pasta: pastas primeiro, depois arquivos, em ordem alfabética (sem `.` e `..`).
    pub async fn list(&self, dir: &str) -> Result<Vec<Entry>, SshError> {
        let mut out = Vec::new();
        for e in self.sftp.read_dir(dir).await.map_err(err)? {
            let name = e.file_name();
            if !is_plain_name(&name) {
                continue;
            }
            let path = join(dir, &name);
            let m = e.metadata();
            let ft = e.file_type();
            let symlink = ft == FileType::Symlink;
            let (kind, size, mtime) = if symlink {
                // Segue o link para saber se aponta para pasta; link quebrado vira "outro".
                match self.sftp.metadata(path.clone()).await {
                    Ok(t) => (kind_of(t.file_type()), t.len(), modified(&t)),
                    Err(_) => (Kind::Other, 0, modified(&m)),
                }
            } else {
                (kind_of(ft), m.len(), modified(&m))
            };
            out.push(Entry {
                name,
                path,
                kind,
                symlink,
                size,
                modified: mtime,
                mode: m.permissions,
            });
        }
        out.sort_by(|a, b| {
            (a.kind != Kind::Dir)
                .cmp(&(b.kind != Kind::Dir))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(out)
    }

    pub async fn mkdir(&self, path: &str) -> Result<(), SshError> {
        self.sftp.create_dir(path).await.map_err(err)
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), SshError> {
        // Não sobrescreve em silêncio: o destino precisa estar livre.
        if self.sftp.try_exists(to.to_string()).await.map_err(err)? {
            return Err(SshError::Other(format!("já existe: {to}")));
        }
        self.sftp.rename(from, to).await.map_err(err)
    }

    /// Troca as permissões de um item (só os 12 bits `rwx`+especiais). Com `recursive` e sendo pasta, vale para
    /// tudo o que há dentro (links simbólicos não são seguidos nem alterados).
    pub async fn chmod(&self, path: &str, mode: u32, recursive: bool) -> Result<(), SshError> {
        let m = self
            .sftp
            .symlink_metadata(path.to_string())
            .await
            .map_err(err)?;
        match m.file_type() {
            FileType::Symlink => return Ok(()),
            FileType::Dir if recursive => return self.chmod_tree(path, mode & 0o7777, 0).await,
            _ => {}
        }
        self.set_mode(path, mode & 0o7777).await
    }

    async fn set_mode(&self, path: &str, mode: u32) -> Result<(), SshError> {
        let attrs = russh_sftp::protocol::FileAttributes {
            permissions: Some(mode),
            ..Default::default()
        };
        self.sftp
            .set_metadata(path.to_string(), attrs)
            .await
            .map_err(err)
    }

    fn chmod_tree<'a>(
        &'a self,
        dir: &'a str,
        mode: u32,
        depth: usize,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), SshError>> + Send + 'a>>
    {
        Box::pin(async move {
            if depth > MAX_DEPTH {
                return Err(SshError::Other("pasta muito profunda".into()));
            }
            self.set_mode(dir, mode).await?;
            for e in self.sftp.read_dir(dir).await.map_err(err)? {
                let name = e.file_name();
                if !is_plain_name(&name) {
                    continue;
                }
                let p = join(dir, &name);
                match e.file_type() {
                    FileType::Dir => self.chmod_tree(&p, mode, depth + 1).await?,
                    FileType::Symlink => {}
                    _ => self.set_mode(&p, mode).await?,
                }
            }
            Ok(())
        })
    }

    /// Apaga um arquivo (ou link) ou uma pasta **com tudo dentro** (`recursive`). Sem `recursive`, só
    /// pasta vazia. Links simbólicos são apagados como links, nunca seguidos.
    pub async fn remove(&self, path: &str, recursive: bool) -> Result<(), SshError> {
        let m = self
            .sftp
            .symlink_metadata(path.to_string())
            .await
            .map_err(err)?;
        if m.file_type() != FileType::Dir {
            return self.sftp.remove_file(path).await.map_err(err);
        }
        if !recursive {
            return self.sftp.remove_dir(path).await.map_err(err);
        }
        self.remove_tree(path, 0).await
    }

    fn remove_tree<'a>(
        &'a self,
        dir: &'a str,
        depth: usize,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = Result<(), SshError>> + Send + 'a>>
    {
        Box::pin(async move {
            if depth > MAX_DEPTH {
                return Err(SshError::Other("pasta muito profunda".into()));
            }
            for e in self.sftp.read_dir(dir).await.map_err(err)? {
                let name = e.file_name();
                if !is_plain_name(&name) {
                    continue;
                }
                let p = join(dir, &name);
                if e.file_type() == FileType::Dir {
                    self.remove_tree(&p, depth + 1).await?;
                } else {
                    self.sftp.remove_file(p).await.map_err(err)?;
                }
            }
            self.sftp.remove_dir(dir).await.map_err(err)
        })
    }

    /// Baixa `remote` para `local`. Sem `overwrite`, recusa um destino que já existe. `progress(feito, total)`
    /// é chamado a cada pedaço; `cancel` interrompe (e apaga o arquivo parcial).
    pub async fn download(
        &self,
        remote: &str,
        local: &Path,
        overwrite: bool,
        cancel: &AtomicBool,
        progress: &(dyn Fn(u64, u64) + Send + Sync),
    ) -> Result<u64, SshError> {
        if !overwrite && local.exists() {
            return Err(SshError::Other(format!("já existe: {}", local.display())));
        }
        let total = self
            .sftp
            .metadata(remote.to_string())
            .await
            .map_err(err)?
            .len();
        let mut src = self.sftp.open(remote).await.map_err(err)?;
        let mut dst = tokio::fs::File::create(local).await.map_err(err)?;
        let mut buf = vec![0u8; CHUNK];
        let mut done = 0u64;
        let result: Result<(), SshError> = async {
            loop {
                if cancel.load(Ordering::Relaxed) {
                    return Err(SshError::Other("cancelado".into()));
                }
                let n = src.read(&mut buf).await.map_err(err)?;
                if n == 0 {
                    break;
                }
                dst.write_all(&buf[..n]).await.map_err(err)?;
                done += n as u64;
                progress(done, total);
            }
            dst.flush().await.map_err(err)
        }
        .await;
        drop(dst);
        if result.is_err() {
            let _ = tokio::fs::remove_file(local).await; // nunca deixa um arquivo pela metade
        }
        result.map(|_| done)
    }

    /// Envia `local` para `remote`. Sem `overwrite`, o servidor recusa se o destino já existe.
    pub async fn upload(
        &self,
        local: &Path,
        remote: &str,
        overwrite: bool,
        cancel: &AtomicBool,
        progress: &(dyn Fn(u64, u64) + Send + Sync),
    ) -> Result<u64, SshError> {
        let mut src = tokio::fs::File::open(local).await.map_err(err)?;
        let total = src.metadata().await.map_err(err)?.len();
        let flags = OpenFlags::WRITE
            | OpenFlags::CREATE
            | if overwrite {
                OpenFlags::TRUNCATE
            } else {
                OpenFlags::EXCLUDE
            };
        let mut dst = self
            .sftp
            .open_with_flags(remote, flags)
            .await
            .map_err(|e| {
                if overwrite {
                    err(e)
                } else {
                    SshError::Other(format!("já existe ou não pode ser criado: {remote}"))
                }
            })?;
        let mut buf = vec![0u8; CHUNK];
        let mut done = 0u64;
        let result: Result<(), SshError> = async {
            loop {
                if cancel.load(Ordering::Relaxed) {
                    return Err(SshError::Other("cancelado".into()));
                }
                let n = src.read(&mut buf).await.map_err(err)?;
                if n == 0 {
                    break;
                }
                dst.write_all(&buf[..n]).await.map_err(err)?;
                done += n as u64;
                progress(done, total);
            }
            dst.flush().await.map_err(err)?;
            dst.shutdown().await.map_err(err)
        }
        .await;
        if result.is_err() {
            drop(dst);
            let _ = self.sftp.remove_file(remote).await; // nunca deixa um arquivo pela metade
        }
        result.map(|_| done)
    }

    /// Tipo e tamanho de um caminho (seguindo links); `None` se não existe.
    pub async fn stat(&self, path: &str) -> Result<Option<(Kind, u64)>, SshError> {
        if !self.sftp.try_exists(path.to_string()).await.map_err(err)? {
            return Ok(None);
        }
        let m = self.sftp.metadata(path.to_string()).await.map_err(err)?;
        Ok(Some((kind_of(m.file_type()), m.len())))
    }

    /// Última modificação (segundos desde 1970) e tamanho de um item, seguindo links; `None` se não existe.
    pub async fn modified_and_size(
        &self,
        path: &str,
    ) -> Result<Option<(Option<u64>, u64)>, SshError> {
        if !self.sftp.try_exists(path.to_string()).await.map_err(err)? {
            return Ok(None);
        }
        let m = self.sftp.metadata(path.to_string()).await.map_err(err)?;
        Ok(Some((modified(&m), m.len())))
    }

    /// Abre um arquivo remoto para leitura (para copiar entre origens).
    pub async fn open_read(&self, path: &str) -> Result<russh_sftp::client::fs::File, SshError> {
        self.sftp.open(path).await.map_err(err)
    }

    /// Abre (cria) um arquivo remoto para escrita. Sem `overwrite`, falha se já existe.
    pub async fn open_write(
        &self,
        path: &str,
        overwrite: bool,
    ) -> Result<russh_sftp::client::fs::File, SshError> {
        let flags = OpenFlags::WRITE
            | OpenFlags::CREATE
            | if overwrite {
                OpenFlags::TRUNCATE
            } else {
                OpenFlags::EXCLUDE
            };
        self.sftp
            .open_with_flags(path, flags)
            .await
            .map_err(|e| SshError::Other(format!("não foi possível criar {path}: {e}")))
    }

    pub async fn remove_file(&self, path: &str) -> Result<(), SshError> {
        self.sftp.remove_file(path).await.map_err(err)
    }

    pub async fn close(&self) {
        let _ = self.sftp.close().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn join_uses_one_slash() {
        assert_eq!(join("/home/a", "x"), "/home/a/x");
        assert_eq!(join("/", "x"), "/x");
        assert_eq!(join("/home/a/", "x"), "/home/a/x");
    }

    #[test]
    fn plain_names_never_escape_the_folder() {
        for ok in ["a", "a b", ".bashrc", "arquivo.tar.gz", "ç"] {
            assert!(is_plain_name(ok), "{ok}");
        }
        for bad in ["", ".", "..", "a/b", "../x", "/etc", "a\0b"] {
            assert!(!is_plain_name(bad), "{bad:?}");
        }
    }
}
