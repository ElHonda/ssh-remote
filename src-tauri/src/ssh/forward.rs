//! Túneis (port forwarding) salvos na conexão: local (-L), dinâmico (-D, proxy SOCKS5) e remoto (-R).
//! Local e SOCKS5 escutam SEMPRE em 127.0.0.1 neste computador; o remoto pede ao servidor escutar
//! em `bind_host` (padrão 127.0.0.1). Fecham junto com a sessão.
//! O app não executa nada no servidor: só abre canais `direct-tcpip` / pedidos `tcpip-forward` pelo SSH.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::client::{ChannelOpenHandle, Handle, Msg};
use russh::{Channel, ChannelOpenFailure};
use serde::Serialize;
use tokio::io::{copy_bidirectional, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::task::{JoinHandle, JoinSet};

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

/// Rota de um túnel remoto (-R): o que o servidor escuta (a chave é a porta DELE) e para onde levar, daqui.
struct Route {
    host: String,
    port: u16,
    /// Conexões em curso deste túnel; descartar a rota as derruba.
    conns: JoinSet<()>,
    /// Sondagens de escuta ainda por chegar: o servidor traz a conexão de teste de volta e ela é recusada
    /// sem tocar o destino (ver `verify_listen`).
    probes: u32,
}

/// Rotas dos túneis remotos da sessão. Compartilhada com o handler do SSH, que consulta aqui quando o servidor
/// abre um canal: porta que não está registrada é recusada (o servidor nunca escolhe o destino).
#[derive(Default)]
pub(crate) struct RemoteRoutes(Mutex<HashMap<u32, Route>>);

impl RemoteRoutes {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u32, Route>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Registra a rota; `false` se a porta do servidor já tem uma (outro túnel remoto da sessão).
    fn register(&self, server_port: u32, host: String, port: u16) -> bool {
        let mut m = self.lock();
        if m.contains_key(&server_port) {
            return false;
        }
        m.insert(
            server_port,
            Route {
                host,
                port,
                conns: JoinSet::new(),
                probes: 0,
            },
        );
        true
    }

    fn unregister(&self, server_port: u32) {
        self.lock().remove(&server_port); // descartar a rota aborta as conexões
    }

    /// Anuncia uma sondagem a caminho nesta porta.
    fn expect_probe(&self, server_port: u32) {
        if let Some(r) = self.lock().get_mut(&server_port) {
            r.probes += 1;
        }
    }

    /// Há sondagem a caminho? Se sim, consome uma: o handler recusa essa conexão sem alcançar o destino.
    pub(crate) fn take_probe(&self, server_port: u32) -> bool {
        match self.lock().get_mut(&server_port) {
            Some(r) if r.probes > 0 => {
                r.probes -= 1;
                true
            }
            _ => false,
        }
    }

    fn probes_pending(&self, server_port: u32) -> bool {
        self.lock().get(&server_port).is_some_and(|r| r.probes > 0)
    }

    fn clear_probes(&self, server_port: u32) {
        if let Some(r) = self.lock().get_mut(&server_port) {
            r.probes = 0;
        }
    }

    /// Destino registrado para a porta do servidor.
    pub(crate) fn dest(&self, server_port: u32) -> Option<(String, u16)> {
        self.lock()
            .get(&server_port)
            .map(|r| (r.host.clone(), r.port))
    }

    /// Roda a tarefa de uma conexão sob a rota (ela cai junto se o túnel fechar).
    pub(crate) fn spawn<F>(&self, server_port: u32, task: F) -> bool
    where
        F: std::future::Future<Output = ()> + Send + 'static,
    {
        match self.lock().get_mut(&server_port) {
            Some(r) => {
                r.conns.spawn(task);
                true
            }
            None => false,
        }
    }
}

/// Liga uma conexão que o servidor trouxe pelo túnel remoto ao destino local: conecta primeiro (com tempo limite)
/// e só então aceita o canal; se não conectar, recusa o canal.
pub(crate) async fn relay_remote(
    channel: Channel<Msg>,
    reply: ChannelOpenHandle,
    host: String,
    port: u16,
) {
    let local = tokio::time::timeout(
        Duration::from_secs(10),
        TcpStream::connect((host.as_str(), port)),
    )
    .await;
    let Ok(Ok(mut sock)) = local else {
        reply.reject(ChannelOpenFailure::ConnectFailed).await;
        return;
    };
    reply.accept().await;
    let mut stream = channel.into_stream();
    let _ = copy_bidirectional(&mut sock, &mut stream).await;
}

/// IP que vale sondar: um IP específico, que não seja o loopback padrão (127.0.0.1 / ::1, onde o sshd escuta de
/// qualquer jeito) nem coringa (0.0.0.0, ::, *): para esses o app não sabe qual endereço o servidor tem.
fn probe_addr(f: &Forward) -> Option<std::net::IpAddr> {
    if f.kind != ForwardKind::Remote {
        return None;
    }
    let h = f
        .listen_host()
        .trim_start_matches('[')
        .trim_end_matches(']');
    let ip: std::net::IpAddr = h.parse().ok()?;
    let std_loopback =
        ip == std::net::IpAddr::from([127, 0, 0, 1]) || ip == std::net::Ipv6Addr::LOCALHOST;
    (!ip.is_unspecified() && !std_loopback).then_some(ip)
}

struct Entry {
    forward: Forward,
    adhoc: bool,
    error: Option<String>,
    closed: bool,
    task: Option<JoinHandle<()>>,
    /// Túnel remoto aberto no servidor (a rota está registrada).
    remote_open: bool,
    routes: Arc<RemoteRoutes>,
}

impl Entry {
    fn stop(&mut self) {
        if let Some(t) = self.task.take() {
            t.abort(); // solta a porta e, pelo JoinSet, as conexões em curso
        }
        if self.remote_open {
            self.remote_open = false;
            self.routes.unregister(self.forward.bind_port as u32);
        }
    }
}

/// Os túneis de uma sessão, na ordem em que foram abertos (o índice identifica cada um). Descartar fecha todos
/// (as conexões em curso também).
pub struct Tunnels {
    session: Arc<Handle<Client>>,
    routes: Arc<RemoteRoutes>,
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
    /// Abre os túneis salvos. Um túnel inválido ou com a porta ocupada vira `error` e não impede os outros.
    /// Os remotos (-R) **não abrem sozinhos**: mudam o servidor (ele passa a escutar uma porta e a alcançar algo
    /// daqui), então ficam «fechados» até o usuário abri-los na lista.
    pub(crate) async fn start(
        session: Arc<Handle<Client>>,
        routes: Arc<RemoteRoutes>,
        forwards: &[Forward],
    ) -> Self {
        let mut t = Tunnels {
            session,
            routes,
            entries: Vec::new(),
        };
        for f in forwards {
            if f.kind == ForwardKind::Remote {
                t.add_closed(f.clone());
            } else {
                t.add(f.clone(), false).await;
            }
        }
        t
    }

    fn new_entry(&self, forward: Forward, adhoc: bool) -> Entry {
        Entry {
            forward,
            adhoc,
            error: None,
            closed: false,
            task: None,
            remote_open: false,
            routes: self.routes.clone(),
        }
    }

    fn add_closed(&mut self, forward: Forward) {
        let mut e = self.new_entry(forward, false);
        e.closed = true;
        self.entries.push(e);
    }

    /// Abre mais um túnel (inclusive avulso, que não está salvo na conexão) e devolve o índice dele.
    pub(crate) async fn add(&mut self, forward: Forward, adhoc: bool) -> usize {
        let mut e = self.new_entry(forward, adhoc);
        self.listen(&mut e).await;
        self.entries.push(e);
        self.entries.len() - 1
    }

    async fn listen(&self, e: &mut Entry) {
        e.error = match e.forward.validate() {
            Some(m) => Some(m),
            None if e.forward.kind == ForwardKind::Remote => self.open_remote(e).await,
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

    /// Pede ao servidor que escute a porta do túnel remoto e registra a rota. Devolve o erro, se houver.
    async fn open_remote(&self, e: &mut Entry) -> Option<String> {
        let port = e.forward.bind_port as u32;
        let host = e.forward.listen_host().to_string();
        // A rota entra ANTES do pedido: o servidor pode trazer uma conexão logo que aceitar.
        if !self.routes.register(
            port,
            e.forward.dest_host.trim().to_string(),
            e.forward.dest_port,
        ) {
            return Some(format!(
                "a porta {port} do servidor já é usada por outro túnel remoto desta sessão"
            ));
        }
        match self.session.tcpip_forward(&host, port).await {
            Ok(_) => {
                e.remote_open = true;
                // O sshd responde «ok» mesmo quando ignora o endereço (GatewayPorts no): confere se escuta mesmo.
                if let Some(problem) = self.verify_listen(&e.forward).await {
                    self.cancel_remote(e).await;
                    e.remote_open = false;
                    self.routes.unregister(port);
                    return Some(problem);
                }
                None
            }
            Err(err) => {
                self.routes.unregister(port);
                Some(match err {
                    russh::Error::RequestDenied => format!(
                        "o servidor recusou escutar em {host}:{port} (porta em uso, encaminhamento remoto desativado ou GatewayPorts não permite esse endereço)"
                    ),
                    other => format!("não foi possível abrir {host}:{port} no servidor: {other}"),
                })
            }
        }
    }

    /// Confere se o servidor escuta no IP pedido (só quando `bind_host` é um IP específico). Pelo próprio canal SSH
    /// (`direct-tcpip` do servidor para ele mesmo): sem comando no servidor e sem passar por firewall. A conexão de
    /// teste volta pelo túnel e é recusada sem alcançar o destino. `Some(erro)` só quando há certeza de que não escuta;
    /// se a sondagem não for conclusiva (tempo esgotado, etc.), o túnel segue aberto.
    async fn verify_listen(&self, f: &Forward) -> Option<String> {
        let ip = probe_addr(f)?;
        let port = f.bind_port as u32;
        self.routes.expect_probe(port);
        let probe = tokio::time::timeout(
            Duration::from_secs(5),
            self.session
                .channel_open_direct_tcpip(ip.to_string(), port, "127.0.0.1", 0),
        )
        .await;
        match probe {
            Ok(Ok(ch)) => {
                let _ = ch.close().await;
                // Espera a conexão de teste voltar e ser descartada (no máximo 2 s).
                for _ in 0..20 {
                    if !self.routes.probes_pending(port) {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
                self.routes.clear_probes(port);
                None
            }
            Ok(Err(russh::Error::ChannelOpenFailure(_))) => {
                self.routes.clear_probes(port);
                Some(format!(
                    "o servidor aceitou o túnel, mas não escuta em {ip}:{port}: o sshd provavelmente está com GatewayPorts desligado e escutou só em localhost (use GatewayPorts clientspecified ou yes no servidor, ou deixe o endereço de escuta vazio)"
                ))
            }
            _ => {
                self.routes.clear_probes(port);
                None
            }
        }
    }

    /// Avisa o servidor que um túnel remoto aberto deixa de escutar (as conexões em curso caem em `stop`).
    async fn cancel_remote(&self, e: &Entry) {
        if e.remote_open {
            let _ = self
                .session
                .cancel_tcpip_forward(e.forward.listen_host(), e.forward.bind_port as u32)
                .await;
        }
    }

    /// Fecha o túnel `index` (e as conexões dele). `false` se o índice não existe.
    pub(crate) async fn close(&mut self, index: usize) -> bool {
        let Some(e) = self.entries.get(index) else {
            return false;
        };
        self.cancel_remote(e).await;
        let e = &mut self.entries[index];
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
        let mut e = self.new_entry(
            self.entries[index].forward.clone(),
            self.entries[index].adhoc,
        );
        self.cancel_remote(&self.entries[index]).await;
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
        // O -R não escuta daqui: quem recebe as conexões é o servidor (`relay_remote`).
        ForwardKind::Remote => return Ok(()),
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
    fn remote_routes_register_once_and_forget_the_connections_with_the_route() {
        let r = RemoteRoutes::default();
        assert!(r.dest(9000).is_none());
        assert!(r.register(9000, "localhost".into(), 3000));
        assert!(
            !r.register(9000, "outro".into(), 1),
            "a porta do servidor só tem uma rota"
        );
        assert_eq!(r.dest(9000), Some(("localhost".into(), 3000)));
        assert!(r.dest(9001).is_none(), "porta não registrada: sem destino");
        r.unregister(9000);
        assert!(r.dest(9000).is_none());
        assert!(
            r.register(9000, "outro".into(), 1),
            "depois de fechar, a porta volta a ser livre"
        );
    }

    #[tokio::test]
    async fn spawn_only_runs_under_a_registered_route_and_dies_with_it() {
        let r = RemoteRoutes::default();
        assert!(!r.spawn(1, async {}), "sem rota, nada roda");
        r.register(1, "h".into(), 1);
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        assert!(r.spawn(1, async move {
            let _keep = tx; // cai junto com a tarefa
            std::future::pending::<()>().await;
        }));
        r.unregister(1);
        assert!(
            rx.await.is_err(),
            "a conexão em curso foi abortada com a rota"
        );
    }

    #[test]
    fn only_a_specific_non_standard_ip_is_worth_probing() {
        let mk = |kind, host: &str| Forward {
            kind,
            bind_port: 9000,
            bind_host: host.into(),
            dest_host: "localhost".into(),
            dest_port: 3000,
        };
        let r = |h: &str| probe_addr(&mk(ForwardKind::Remote, h));
        assert_eq!(r("10.0.0.5"), Some("10.0.0.5".parse().unwrap()));
        assert_eq!(r(" 127.0.0.2 "), Some("127.0.0.2".parse().unwrap()));
        assert_eq!(r("[2001:db8::1]"), Some("2001:db8::1".parse().unwrap()));
        for none in [
            "",
            "127.0.0.1",
            "::1",
            "[::1]",
            "0.0.0.0",
            "::",
            "*",
            "localhost",
            "srv.interno",
        ] {
            assert_eq!(r(none), None, "{none:?} não se sonda");
        }
        assert_eq!(probe_addr(&mk(ForwardKind::Local, "10.0.0.5")), None);
    }

    #[test]
    fn remote_forward_needs_a_destination_and_its_own_port_message() {
        let remote = Forward {
            kind: ForwardKind::Remote,
            bind_port: 9000,
            bind_host: String::new(),
            dest_host: "localhost".into(),
            dest_port: 3000,
        };
        assert_eq!(remote.validate(), None);
        assert_eq!(remote.listen_host(), "127.0.0.1");
        let mut exposed = remote.clone();
        exposed.bind_host = "0.0.0.0".into();
        assert_eq!(exposed.listen_host(), "0.0.0.0");
        for ok in [
            "localhost",
            "0.0.0.0",
            "::",
            "[::1]",
            "10.0.0.5",
            "*",
            " 127.0.0.1 ",
            "",
        ] {
            let mut f = remote.clone();
            f.bind_host = ok.into();
            assert_eq!(f.validate(), None, "{ok:?} deveria valer");
        }
        for bad in ["a b", "0.0.0.0;x", "ho\nst", "a/b", "é", &"a".repeat(254)] {
            let mut f = remote.clone();
            f.bind_host = bad.into();
            assert!(
                f.validate().unwrap().contains("endereço de escuta"),
                "{bad:?} deveria ser recusado"
            );
        }
        // Nos outros tipos o campo é ignorado (não derruba um túnel local por um valor que não usa).
        let mut local = remote.clone();
        local.kind = ForwardKind::Local;
        local.bind_host = "a b".into();
        assert_eq!(local.validate(), None);
        let mut f = remote.clone();
        f.bind_port = 0;
        assert!(f.validate().unwrap().contains("remoto"));
        let mut f = remote.clone();
        f.dest_host = " ".into();
        assert!(f.validate().unwrap().contains("host de destino"));
        let mut f = remote;
        f.dest_port = 0;
        assert!(f.validate().unwrap().contains("porta de destino"));
    }

    #[test]
    fn validation_explains_what_is_missing() {
        let ok = Forward {
            kind: ForwardKind::Local,
            bind_port: 8080,
            bind_host: String::new(),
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
            bind_host: String::new(),
            dest_host: String::new(),
            dest_port: 0,
        };
        assert_eq!(socks.validate(), None);
    }
}
