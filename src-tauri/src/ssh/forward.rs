//! Túneis (port forwarding) salvos na conexão: local (-L) e dinâmico (-D, proxy SOCKS5).
//! Escutam SEMPRE em 127.0.0.1 (nunca expõem a porta à rede) e fecham junto com a sessão.
//! O app não executa nada no servidor: só abre canais `direct-tcpip` pelo SSH já autenticado.

use std::net::SocketAddr;
use std::sync::Arc;

use russh::client::Handle;
use serde::Serialize;
use tokio::io::{copy_bidirectional, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::JoinHandle;

use super::session::Client;
use crate::model::{Forward, ForwardKind};

/// Estado de um túnel: `error` = não conseguiu abrir; `closed` = fechado por ordem do usuário (pode ser reaberto).
/// Sem nenhum dos dois, o túnel está escutando.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ForwardStatus {
    pub forward: Forward,
    pub error: Option<String>,
    pub closed: bool,
    /// Aberto só para esta sessão (não vem da conexão): some quando a sessão acaba ou reconecta.
    pub adhoc: bool,
}

struct Entry {
    forward: Forward,
    adhoc: bool,
    error: Option<String>,
    closed: bool,
    task: Option<JoinHandle<()>>,
}

impl Entry {
    fn stop(&mut self) {
        if let Some(t) = self.task.take() {
            t.abort(); // solta a porta e, pelo JoinSet, as conexões em curso
        }
    }
}

/// Os túneis de uma sessão, na ordem em que foram abertos (o índice identifica cada um). Descartar fecha todos
/// (as conexões em curso também).
pub struct Tunnels {
    session: Arc<Handle<Client>>,
    entries: Vec<Entry>,
}

impl Drop for Tunnels {
    fn drop(&mut self) {
        for e in &mut self.entries {
            e.stop();
        }
    }
}

impl Tunnels {
    /// Abre os túneis. Um túnel inválido ou com a porta ocupada vira `error` e não impede os outros.
    pub(crate) async fn start(session: Arc<Handle<Client>>, forwards: &[Forward]) -> Self {
        let mut t = Tunnels {
            session,
            entries: Vec::new(),
        };
        for f in forwards {
            t.add(f.clone(), false).await;
        }
        t
    }

    /// Abre mais um túnel (inclusive avulso, que não está salvo na conexão) e devolve o índice dele.
    pub(crate) async fn add(&mut self, forward: Forward, adhoc: bool) -> usize {
        let mut e = Entry {
            forward,
            adhoc,
            error: None,
            closed: false,
            task: None,
        };
        self.listen(&mut e).await;
        self.entries.push(e);
        self.entries.len() - 1
    }

    async fn listen(&self, e: &mut Entry) {
        e.error = match e.forward.validate() {
            Some(m) => Some(m),
            None => match TcpListener::bind(("127.0.0.1", e.forward.bind_port)).await {
                Ok(listener) => {
                    e.task = Some(tokio::spawn(accept_loop(
                        self.session.clone(),
                        e.forward.clone(),
                        listener,
                    )));
                    None
                }
                Err(err) => Some(format!(
                    "não foi possível escutar em 127.0.0.1:{}: {err}",
                    e.forward.bind_port
                )),
            },
        };
    }

    /// Fecha o túnel `index` (e as conexões dele). `false` se o índice não existe.
    pub(crate) fn close(&mut self, index: usize) -> bool {
        let Some(e) = self.entries.get_mut(index) else {
            return false;
        };
        e.stop();
        e.error = None;
        e.closed = true;
        true
    }

    /// Reabre um túnel fechado (ou que falhou). `false` se o índice não existe.
    pub(crate) async fn reopen(&mut self, index: usize) -> bool {
        if index >= self.entries.len() {
            return false;
        }
        let mut e = Entry {
            forward: self.entries[index].forward.clone(),
            adhoc: self.entries[index].adhoc,
            error: None,
            closed: false,
            task: None,
        };
        self.entries[index].stop();
        self.listen(&mut e).await;
        self.entries[index] = e;
        true
    }

    pub(crate) fn status(&self) -> Vec<ForwardStatus> {
        self.entries
            .iter()
            .map(|e| ForwardStatus {
                forward: e.forward.clone(),
                error: e.error.clone(),
                closed: e.closed,
                adhoc: e.adhoc,
            })
            .collect()
    }
}

async fn accept_loop(session: Arc<Handle<Client>>, f: Forward, listener: TcpListener) {
    // As conexões ficam num JoinSet: se esta tarefa for abortada (túnel fechado), elas caem junto.
    let mut conns = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                let Ok((sock, peer)) = accepted else { return };
                let (session, f) = (session.clone(), f.clone());
                conns.spawn(async move {
                    let _ = serve(session, f, sock, peer).await;
                });
            }
            Some(_) = conns.join_next(), if !conns.is_empty() => {}
        }
    }
}

async fn serve(
    session: Arc<Handle<Client>>,
    f: Forward,
    mut sock: TcpStream,
    peer: SocketAddr,
) -> std::io::Result<()> {
    let (host, port) = match f.kind {
        ForwardKind::Local => (f.dest_host.clone(), f.dest_port),
        ForwardKind::Dynamic => match socks5_handshake(&mut sock).await {
            Ok(d) => d,
            Err(_) => return Ok(()),
        },
    };
    let opened = session
        .channel_open_direct_tcpip(host, port as u32, peer.ip().to_string(), peer.port() as u32)
        .await;
    let channel = match opened {
        Ok(c) => c,
        Err(_) => {
            if f.kind == ForwardKind::Dynamic {
                let _ = sock.write_all(&socks_reply(SOCKS_REFUSED)).await;
            }
            return Ok(());
        }
    };
    if f.kind == ForwardKind::Dynamic {
        sock.write_all(&socks_reply(SOCKS_OK)).await?;
    }
    let mut stream = channel.into_stream();
    copy_bidirectional(&mut sock, &mut stream).await.map(|_| ())
}

const SOCKS_OK: u8 = 0;
const SOCKS_REFUSED: u8 = 5;
const SOCKS_CMD_UNSUPPORTED: u8 = 7;
const SOCKS_ATYP_UNSUPPORTED: u8 = 8;

fn socks_reply(code: u8) -> [u8; 10] {
    [5, code, 0, 1, 0, 0, 0, 0, 0, 0]
}

/// SOCKS5 sem autenticação, só o comando CONNECT. Devolve o destino pedido.
pub(crate) async fn socks5_handshake<S>(s: &mut S) -> std::io::Result<(String, u16)>
where
    S: AsyncRead + AsyncWrite + Unpin,
{
    let bad = |m: &str| std::io::Error::new(std::io::ErrorKind::InvalidData, m.to_string());
    let mut head = [0u8; 2];
    s.read_exact(&mut head).await?;
    if head[0] != 5 {
        return Err(bad("não é SOCKS5"));
    }
    let mut methods = vec![0u8; head[1] as usize];
    s.read_exact(&mut methods).await?;
    if !methods.contains(&0) {
        s.write_all(&[5, 0xff]).await?;
        return Err(bad("sem método aceito"));
    }
    s.write_all(&[5, 0]).await?;

    let mut req = [0u8; 4];
    s.read_exact(&mut req).await?;
    if req[0] != 5 {
        return Err(bad("versão inválida"));
    }
    if req[1] != 1 {
        s.write_all(&socks_reply(SOCKS_CMD_UNSUPPORTED)).await?;
        return Err(bad("comando não suportado"));
    }
    let host = match req[3] {
        1 => {
            let mut a = [0u8; 4];
            s.read_exact(&mut a).await?;
            std::net::Ipv4Addr::from(a).to_string()
        }
        4 => {
            let mut a = [0u8; 16];
            s.read_exact(&mut a).await?;
            std::net::Ipv6Addr::from(a).to_string()
        }
        3 => {
            let mut n = [0u8; 1];
            s.read_exact(&mut n).await?;
            let mut name = vec![0u8; n[0] as usize];
            s.read_exact(&mut name).await?;
            String::from_utf8(name).map_err(|_| bad("nome inválido"))?
        }
        _ => {
            s.write_all(&socks_reply(SOCKS_ATYP_UNSUPPORTED)).await?;
            return Err(bad("tipo de endereço não suportado"));
        }
    };
    let mut p = [0u8; 2];
    s.read_exact(&mut p).await?;
    Ok((host, u16::from_be_bytes(p)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::duplex;

    async fn run(client_bytes: Vec<u8>) -> (std::io::Result<(String, u16)>, Vec<u8>) {
        let (mut a, mut b) = duplex(1024);
        a.write_all(&client_bytes).await.unwrap();
        let r = socks5_handshake(&mut b).await;
        drop(b);
        let mut out = Vec::new();
        a.read_to_end(&mut out).await.unwrap();
        (r, out)
    }

    #[tokio::test]
    async fn socks5_connect_by_domain_ipv4_and_ipv6() {
        let mut dom = vec![5, 1, 0, 5, 1, 0, 3, 11];
        dom.extend_from_slice(b"example.com");
        dom.extend_from_slice(&443u16.to_be_bytes());
        let (r, out) = run(dom).await;
        assert_eq!(r.unwrap(), ("example.com".to_string(), 443));
        assert_eq!(out, vec![5, 0]);

        let mut v4 = vec![5, 1, 0, 5, 1, 0, 1, 10, 0, 0, 7];
        v4.extend_from_slice(&22u16.to_be_bytes());
        assert_eq!(run(v4).await.0.unwrap(), ("10.0.0.7".to_string(), 22));

        let mut v6 = vec![5, 1, 0, 5, 1, 0, 4];
        v6.extend_from_slice(&std::net::Ipv6Addr::LOCALHOST.octets());
        v6.extend_from_slice(&80u16.to_be_bytes());
        assert_eq!(run(v6).await.0.unwrap(), ("::1".to_string(), 80));
    }

    #[tokio::test]
    async fn socks5_rejects_other_versions_commands_and_auth_only_clients() {
        assert!(run(vec![4, 1, 0]).await.0.is_err());
        // Só aceita autenticação por usuário/senha (0x02): responde "nenhum método".
        let (r, out) = run(vec![5, 1, 2]).await;
        assert!(r.is_err());
        assert_eq!(out, vec![5, 0xff]);
        // BIND (2) não é suportado.
        let (r, out) = run(vec![5, 1, 0, 5, 2, 0, 1, 1, 1, 1, 1, 0, 80]).await;
        assert!(r.is_err());
        assert_eq!(out[2..4], [5, SOCKS_CMD_UNSUPPORTED]);
        // Tipo de endereço desconhecido.
        let (r, out) = run(vec![5, 1, 0, 5, 1, 0, 9]).await;
        assert!(r.is_err());
        assert_eq!(out[3], SOCKS_ATYP_UNSUPPORTED);
    }

    #[test]
    fn validation_explains_what_is_missing() {
        let ok = Forward {
            kind: ForwardKind::Local,
            bind_port: 8080,
            dest_host: "db".into(),
            dest_port: 5432,
        };
        assert_eq!(ok.validate(), None);
        let mut f = ok.clone();
        f.bind_port = 0;
        assert!(f.validate().unwrap().contains("porta local"));
        let mut f = ok.clone();
        f.dest_host = "  ".into();
        assert!(f.validate().unwrap().contains("host de destino"));
        let mut f = ok.clone();
        f.dest_port = 0;
        assert!(f.validate().unwrap().contains("porta de destino"));
        let socks = Forward {
            kind: ForwardKind::Dynamic,
            bind_port: 1080,
            dest_host: String::new(),
            dest_port: 0,
        };
        assert_eq!(socks.validate(), None);
    }
}
