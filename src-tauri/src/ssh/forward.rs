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

/// Resultado de abrir um túnel: `error` vazio = escutando.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ForwardStatus {
    pub forward: Forward,
    pub error: Option<String>,
}

/// Mantém os túneis vivos; descartar fecha todos (as conexões em curso também).
pub struct Tunnels(Vec<JoinHandle<()>>);

impl Drop for Tunnels {
    fn drop(&mut self) {
        for t in &self.0 {
            t.abort();
        }
    }
}

/// Abre os túneis. Um túnel inválido ou com a porta ocupada vira `error` e não impede os outros.
pub(crate) async fn start(
    session: Arc<Handle<Client>>,
    forwards: &[Forward],
) -> (Tunnels, Vec<ForwardStatus>) {
    let mut tasks = Vec::new();
    let mut status = Vec::new();
    for f in forwards {
        let error = match f.validate() {
            Some(e) => Some(e),
            None => match TcpListener::bind(("127.0.0.1", f.bind_port)).await {
                Ok(listener) => {
                    tasks.push(tokio::spawn(accept_loop(
                        session.clone(),
                        f.clone(),
                        listener,
                    )));
                    None
                }
                Err(e) => Some(format!(
                    "não foi possível escutar em 127.0.0.1:{}: {e}",
                    f.bind_port
                )),
            },
        };
        status.push(ForwardStatus {
            forward: f.clone(),
            error,
        });
    }
    (Tunnels(tasks), status)
}

async fn accept_loop(session: Arc<Handle<Client>>, f: Forward, listener: TcpListener) {
    loop {
        let Ok((sock, peer)) = listener.accept().await else {
            return;
        };
        let (session, f) = (session.clone(), f.clone());
        tokio::spawn(async move {
            let _ = serve(session, f, sock, peer).await;
        });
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
