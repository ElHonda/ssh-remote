//! Sessões SSH-2 via russh. Independente do Tauri: a saída sai por um canal tokio.

use russh::keys::{load_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{client, ChannelMsg, Disconnect};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc;

/// Detecção de queda: a cada `interval` envia um keepalive; após `max` sem resposta a sessão cai.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Keepalive {
    pub interval: Duration,
    pub max: usize,
}

impl Default for Keepalive {
    fn default() -> Self {
        Keepalive {
            interval: Duration::from_secs(30),
            max: 3,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Target {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub auth: Auth,
    /// Fingerprint já confiado para este host (None = desconhecido).
    pub known_fingerprint: Option<String>,
    /// Saltos (jump hosts) em ordem, do primeiro ao último antes deste destino.
    pub via: Vec<Target>,
    pub keepalive: Keepalive,
}

#[derive(Debug, Clone)]
pub enum Auth {
    Password(String),
    Key {
        path: String,
        passphrase: Option<String>,
    },
    /// Chaves do agente SSH (`SSH_AUTH_SOCK`).
    Agent,
}

#[derive(Debug, Clone, PartialEq)]
pub enum SshError {
    /// Chave do servidor nunca vista; nada foi enviado ao servidor além do handshake.
    HostKeyUnknown {
        host: String,
        port: u16,
        fingerprint: String,
    },
    /// Chave diferente da confiada: possível MITM. Conexão abortada antes da autenticação.
    HostKeyChanged {
        host: String,
        port: u16,
        expected: String,
        got: String,
    },
    /// A chave privada está cifrada e nenhuma passphrase foi informada.
    PassphraseRequired {
        path: String,
    },
    AuthFailed,
    Other(String),
}

impl std::fmt::Display for SshError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SshError::HostKeyUnknown {
                host,
                port,
                fingerprint,
            } => write!(f, "host key de {host}:{port} desconhecida: {fingerprint}"),
            SshError::HostKeyChanged {
                host,
                port,
                expected,
                got,
            } => write!(
                f,
                "host key de {host}:{port} ALTERADA (esperado {expected}, recebido {got})"
            ),
            SshError::PassphraseRequired { path } => write!(f, "a chave {path} exige passphrase"),
            SshError::AuthFailed => write!(f, "autenticação recusada"),
            SshError::Other(e) => write!(f, "{e}"),
        }
    }
}

fn other<E: std::fmt::Display>(e: E) -> SshError {
    SshError::Other(e.to_string())
}

struct Client {
    known: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
}

impl client::Handler for Client {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let PublicKeyOrCertificate::PublicKey { key, .. } = key else {
            return Ok(false);
        };
        let fp = key.fingerprint(HashAlg::Sha256).to_string();
        *self.seen.lock().unwrap() = Some(fp.clone());
        // Só prossegue (e portanto só autentica) se a chave for a já confiada.
        Ok(self.known.as_deref() == Some(fp.as_str()))
    }
}

fn config(k: Keepalive) -> Arc<client::Config> {
    Arc::new(client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(k.interval),
        keepalive_max: k.max,
        ..Default::default()
    })
}

/// Traduz uma falha de handshake em erro de host key quando a causa foi a política de fingerprint.
fn handshake_error(t: &Target, seen: &Mutex<Option<String>>, e: russh::Error) -> SshError {
    let got = seen.lock().unwrap().clone();
    let (host, port) = (t.host.clone(), t.port);
    match (got, &t.known_fingerprint) {
        (Some(fingerprint), None) => SshError::HostKeyUnknown {
            host,
            port,
            fingerprint,
        },
        (Some(got), Some(k)) if &got != k => SshError::HostKeyChanged {
            host,
            port,
            expected: k.clone(),
            got,
        },
        _ => other(e),
    }
}

async fn authenticate(session: &mut client::Handle<Client>, t: &Target) -> Result<bool, SshError> {
    Ok(match &t.auth {
        Auth::Password(p) => session
            .authenticate_password(&t.user, p)
            .await
            .map_err(other)?
            .success(),
        Auth::Key { path, passphrase } => {
            let key = load_secret_key(path, passphrase.as_deref()).map_err(|e| match e {
                russh::keys::Error::KeyIsEncrypted => {
                    SshError::PassphraseRequired { path: path.clone() }
                }
                e if passphrase.is_some() => {
                    other(format!("passphrase incorreta ou chave inválida ({e})"))
                }
                e => other(e),
            })?;
            let hash = session
                .best_supported_rsa_hash()
                .await
                .map_err(other)?
                .flatten();
            session
                .authenticate_publickey(&t.user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await
                .map_err(other)?
                .success()
        }
        Auth::Agent => authenticate_with_agent(session, &t.user).await?,
    })
}

#[cfg(unix)]
async fn authenticate_with_agent(
    session: &mut client::Handle<Client>,
    user: &str,
) -> Result<bool, SshError> {
    use russh::keys::agent::{client::AgentClient, AgentIdentity};
    let mut agent = AgentClient::connect_env()
        .await
        .map_err(|e| other(format!("agente SSH indisponível: {e}")))?;
    let ids = agent.request_identities().await.map_err(other)?;
    if ids.is_empty() {
        return Err(other("o agente SSH não tem chaves carregadas"));
    }
    for id in ids {
        let AgentIdentity::PublicKey { key, .. } = id else {
            continue;
        };
        let hash = session
            .best_supported_rsa_hash()
            .await
            .map_err(other)?
            .flatten();
        let res = session
            .authenticate_publickey_with(user, key, hash, &mut agent)
            .await
            .map_err(other)?;
        if res.success() {
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(not(unix))]
async fn authenticate_with_agent(
    _session: &mut client::Handle<Client>,
    _user: &str,
) -> Result<bool, SshError> {
    Err(other("agente SSH ainda não suportado neste sistema"))
}

/// Sessão ao destino. `_hops` mantém vivas as sessões dos saltos: descartá-las derrubaria o túnel.
struct Connected {
    session: client::Handle<Client>,
    _hops: Vec<client::Handle<Client>>,
}

/// Conecta e autentica em cada salto e, por fim, no destino (túnel direct-tcpip entre eles).
async fn connect_and_auth(target: &Target) -> Result<Connected, SshError> {
    let hops: Vec<&Target> = target.via.iter().chain(std::iter::once(target)).collect();
    let mut kept: Vec<client::Handle<Client>> = Vec::new();
    let mut current: Option<client::Handle<Client>> = None;
    for t in hops {
        let seen = Arc::new(Mutex::new(None));
        let handler = Client {
            known: t.known_fingerprint.clone(),
            seen: seen.clone(),
        };
        let connecting = async {
            match &current {
                None => {
                    client::connect(config(t.keepalive), (t.host.as_str(), t.port), handler).await
                }
                Some(prev) => {
                    let ch = prev
                        .channel_open_direct_tcpip(t.host.clone(), t.port as u32, "127.0.0.1", 0)
                        .await?;
                    client::connect_stream(config(t.keepalive), ch.into_stream(), handler).await
                }
            }
        };
        let mut session = tokio::time::timeout(Duration::from_secs(15), connecting)
            .await
            .map_err(|_| other(format!("timeout ao conectar em {}:{}", t.host, t.port)))?
            .map_err(|e| handshake_error(t, &seen, e))?;
        if !authenticate(&mut session, t).await? {
            let _ = session
                .disconnect(Disconnect::ByApplication, "", "en")
                .await;
            return Err(SshError::AuthFailed);
        }
        kept.extend(current.replace(session));
    }
    let session = current.ok_or_else(|| other("sem destino"))?;
    Ok(Connected {
        session,
        _hops: kept,
    })
}

/// Teste de conexão SOMENTE LEITURA: handshake + autenticação e desconecta.
/// Não abre canal, shell nem executa nenhum comando no host.
pub async fn probe(t: &Target) -> Result<(), SshError> {
    let conn = connect_and_auth(t).await?;
    let _ = conn
        .session
        .disconnect(Disconnect::ByApplication, "", "en")
        .await;
    Ok(())
}

pub enum Input {
    Data(Vec<u8>),
    Resize { cols: u32, rows: u32 },
    Close,
}

/// Por que a sessão terminou. `Dropped` = o transporte caiu sem o shell avisar (rede, servidor reiniciado).
#[derive(Debug, Clone, PartialEq)]
pub enum CloseReason {
    /// O shell terminou e informou o código de saída.
    Exited(u32),
    /// Perda de conexão: sem código de saída.
    Dropped(String),
    /// Encerrada por este lado (`Input::Close` ou o handle foi descartado).
    Local,
}

pub enum Output {
    Data(Vec<u8>),
    Closed(CloseReason),
}

/// Abre shell interativo. Nenhum comando é enviado pelo app: só o que o usuário digita.
pub async fn open_shell(
    t: Target,
    cols: u32,
    rows: u32,
    out: mpsc::UnboundedSender<Output>,
) -> Result<mpsc::UnboundedSender<Input>, SshError> {
    let conn = connect_and_auth(&t).await?;
    let mut channel = conn.session.channel_open_session().await.map_err(other)?;
    channel
        .request_pty(true, "xterm-256color", cols, rows, 0, 0, &[])
        .await
        .map_err(other)?;
    channel.request_shell(true).await.map_err(other)?;

    let (tx, mut rx) = mpsc::unbounded_channel::<Input>();
    tokio::spawn(async move {
        let mut exit: Option<u32> = None;
        let lost = |exit: Option<u32>| match exit {
            Some(code) => CloseReason::Exited(code),
            None => CloseReason::Dropped("o servidor encerrou a conexão ou a rede caiu".into()),
        };
        let reason = loop {
            tokio::select! {
                msg = channel.wait() => match msg {
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                        let _ = out.send(Output::Data(data.to_vec()));
                    }
                    // Não sai ainda: dados finais podem chegar depois do status.
                    Some(ChannelMsg::ExitStatus { exit_status }) => exit = Some(exit_status),
                    Some(ChannelMsg::ExitSignal { .. }) => { exit.get_or_insert(255); }
                    Some(ChannelMsg::Close) | None => break lost(exit),
                    Some(_) => {}
                },
                inp = rx.recv() => match inp {
                    Some(Input::Data(d)) => {
                        if channel.data(&d[..]).await.is_err() {
                            break CloseReason::Dropped("erro de escrita".into());
                        }
                    }
                    Some(Input::Resize { cols, rows }) => { let _ = channel.window_change(cols, rows, 0, 0).await; }
                    Some(Input::Close) | None => break CloseReason::Local,
                },
            }
        };
        let _ = conn
            .session
            .disconnect(Disconnect::ByApplication, "", "en")
            .await;
        let _ = out.send(Output::Closed(reason));
    });
    Ok(tx)
}
