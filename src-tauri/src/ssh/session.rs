//! Sessões SSH-2 via russh. Independente do Tauri: a saída sai por um canal tokio.

use russh::keys::{load_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{client, ChannelMsg, Disconnect};
use serde::Serialize;
use std::future::Future;
use std::pin::Pin;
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
    /// Túneis a abrir junto com o shell (só do destino final; saltos não têm).
    pub forwards: Vec<crate::model::Forward>,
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
    /// Keyboard-interactive. `password` (do cofre) responde sozinha a um pedido de senha; o que
    /// sobrar vai para `prompter`, que pergunta ao usuário.
    Interactive {
        password: Option<String>,
        prompter: Option<Prompter>,
    },
}

/// Um campo pedido pelo servidor (ex.: "Password: " ou "Verification code: ").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PromptItem {
    pub prompt: String,
    /// true = o que o usuário digita pode aparecer na tela (código de uso único); false = oculto.
    pub echo: bool,
}

/// Um pedido de resposta do servidor, entregue ao usuário.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PromptRequest {
    pub host: String,
    pub user: String,
    pub name: String,
    pub instructions: String,
    pub prompts: Vec<PromptItem>,
}

pub type PromptFuture = Pin<Box<dyn Future<Output = Option<Vec<String>>> + Send>>;

/// Pergunta ao usuário. Devolve uma resposta por prompt, ou `None` se ele cancelou.
#[derive(Clone)]
pub struct Prompter(pub Arc<dyn Fn(PromptRequest) -> PromptFuture + Send + Sync>);

impl std::fmt::Debug for Prompter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Prompter(..)")
    }
}

impl Target {
    /// Liga o `Prompter` a este alvo e a todos os saltos que usam autenticação interativa.
    pub fn with_prompter(mut self, p: Prompter) -> Self {
        let attach = |auth: &mut Auth| {
            if let Auth::Interactive { prompter, .. } = auth {
                *prompter = Some(p.clone());
            }
        };
        attach(&mut self.auth);
        for hop in &mut self.via {
            attach(&mut hop.auth);
        }
        self
    }
}

/// Máximo de rodadas de perguntas do servidor (evita laço infinito com um servidor mal comportado).
const MAX_INTERACTIVE_ROUNDS: usize = 8;

/// O prompt pede a senha da conta (e não código, token, nova senha…)?
fn looks_like_password(prompt: &str) -> bool {
    let p = prompt.to_lowercase();
    let asks_password = p.contains("password") || p.contains("senha");
    let is_something_else = [
        "code",
        "código",
        "codigo",
        "otp",
        "token",
        "verification",
        "verificação",
        "new ",
        "nova ",
        "retype",
        "again",
        "confirm",
        "current",
    ]
    .iter()
    .any(|w| p.contains(w));
    asks_password && !is_something_else
}

/// Respostas que dispensam o usuário: só quando há senha guardada, ela ainda não foi tentada e
/// **todos** os prompts da rodada pedem a senha. Se o servidor voltar a pedir a senha (porque ela
/// estava errada), a pergunta vai para o usuário em vez de repetir a mesma senha.
pub fn auto_answers(
    prompts: &[PromptItem],
    password: Option<&str>,
    already_used: bool,
) -> Option<Vec<String>> {
    let pw = password?;
    if already_used || prompts.is_empty() || !prompts.iter().all(|p| looks_like_password(&p.prompt))
    {
        return None;
    }
    Some(vec![pw.to_string(); prompts.len()])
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
    /// O usuário cancelou uma pergunta do servidor (keyboard-interactive).
    AuthCancelled,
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
            SshError::AuthCancelled => write!(f, "autenticação cancelada"),
            SshError::Other(e) => write!(f, "{e}"),
        }
    }
}

fn other<E: std::fmt::Display>(e: E) -> SshError {
    SshError::Other(e.to_string())
}

pub(crate) struct Client {
    known: Option<String>,
    seen: Arc<Mutex<Option<String>>>,
    /// Túneis remotos (-R) da sessão: o servidor só alcança o que está registrado aqui.
    remotes: Arc<super::forward::RemoteRoutes>,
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

    /// O servidor trouxe uma conexão por um túnel remoto (-R). Só vale para uma porta que o usuário abriu
    /// (registrada em `remotes`) e vai SEMPRE ao destino registrado, nunca a um que o servidor peça.
    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: russh::Channel<client::Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        // Conexão de teste do próprio app (checagem de GatewayPorts): recusa sem alcançar o destino.
        if self.remotes.take_probe(connected_port) {
            reply.reject(russh::ChannelOpenFailure::ConnectFailed).await;
            return Ok(());
        }
        let Some((host, port)) = self.remotes.dest(connected_port) else {
            reply
                .reject(russh::ChannelOpenFailure::AdministrativelyProhibited)
                .await;
            return Ok(());
        };
        let relay = super::forward::relay_remote(channel, reply, host, port);
        // Sem rota (o túnel fechou entre a consulta e agora), a conexão simplesmente não é atendida.
        self.remotes.spawn(connected_port, relay);
        Ok(())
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
        Auth::Interactive { password, prompter } => {
            authenticate_interactive(session, t, password.as_deref(), prompter.as_ref()).await?
        }
    })
}

async fn authenticate_interactive(
    session: &mut client::Handle<Client>,
    t: &Target,
    password: Option<&str>,
    prompter: Option<&Prompter>,
) -> Result<bool, SshError> {
    use client::KeyboardInteractiveAuthResponse as R;
    let mut resp = session
        .authenticate_keyboard_interactive_start(t.user.clone(), None)
        .await
        .map_err(other)?;
    let mut password_used = false;
    for _ in 0..MAX_INTERACTIVE_ROUNDS {
        match resp {
            R::Success => return Ok(true),
            R::Failure { .. } => return Ok(false),
            R::InfoRequest {
                name,
                instructions,
                prompts,
            } => {
                let items: Vec<PromptItem> = prompts
                    .into_iter()
                    .map(|p| PromptItem {
                        prompt: p.prompt,
                        echo: p.echo,
                    })
                    .collect();
                let answers = if items.is_empty() {
                    Vec::new() // rodada só informativa (banner): responde vazio
                } else if let Some(a) = auto_answers(&items, password, password_used) {
                    password_used = true;
                    a
                } else {
                    let Some(prompter) = prompter else {
                        return Err(other(
                            "o servidor pediu uma resposta interativa, mas não há como perguntar ao usuário",
                        ));
                    };
                    let req = PromptRequest {
                        host: t.host.clone(),
                        user: t.user.clone(),
                        name,
                        instructions,
                        prompts: items.clone(),
                    };
                    match (prompter.0)(req).await {
                        Some(a) if a.len() == items.len() => a,
                        Some(_) => return Err(other("respostas incompletas")),
                        None => return Err(SshError::AuthCancelled),
                    }
                };
                resp = session
                    .authenticate_keyboard_interactive_respond(answers)
                    .await
                    .map_err(other)?;
            }
        }
    }
    Err(other(
        "o servidor fez perguntas demais na autenticação interativa",
    ))
}

/// Tenta cada identidade do agente até uma ser aceita. Serve a qualquer transporte de agente
/// (socket Unix, named pipe do Windows, Pageant).
async fn authenticate_with_identities<S>(
    session: &mut client::Handle<Client>,
    user: &str,
    agent: &mut russh::keys::agent::client::AgentClient<S>,
) -> Result<bool, SshError>
where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static,
{
    use russh::keys::agent::AgentIdentity;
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
            .authenticate_publickey_with(user, key, hash, agent)
            .await
            .map_err(other)?;
        if res.success() {
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(unix)]
async fn authenticate_with_agent(
    session: &mut client::Handle<Client>,
    user: &str,
) -> Result<bool, SshError> {
    use russh::keys::agent::client::AgentClient;
    let mut agent = AgentClient::connect_env()
        .await
        .map_err(|e| other(format!("agente SSH indisponível: {e}")))?;
    authenticate_with_identities(session, user, &mut agent).await
}

/// Pipe do serviço "OpenSSH Authentication Agent" do Windows.
#[cfg_attr(not(windows), allow(dead_code))]
const WINDOWS_OPENSSH_PIPE: &str = r"\\.\pipe\openssh-ssh-agent";

/// Qual pipe usar no Windows: o de `SSH_AUTH_SOCK`, se ele apontar para um pipe, senão o padrão.
#[cfg_attr(not(windows), allow(dead_code))]
fn windows_agent_pipe(ssh_auth_sock: Option<&str>) -> String {
    match ssh_auth_sock {
        Some(p) if p.starts_with(r"\\.\pipe\") => p.to_string(),
        _ => WINDOWS_OPENSSH_PIPE.to_string(),
    }
}

/// No Windows há dois agentes comuns: o serviço OpenSSH (named pipe) e o Pageant (do PuTTY).
/// Tenta o pipe primeiro e, se não houver, o Pageant.
#[cfg(windows)]
async fn authenticate_with_agent(
    session: &mut client::Handle<Client>,
    user: &str,
) -> Result<bool, SshError> {
    use russh::keys::agent::client::AgentClient;
    const WAIT: Duration = Duration::from_secs(5);
    let pipe = windows_agent_pipe(std::env::var("SSH_AUTH_SOCK").ok().as_deref());
    let pipe_error = match tokio::time::timeout(WAIT, AgentClient::connect_named_pipe(&pipe)).await
    {
        Ok(Ok(mut agent)) => return authenticate_with_identities(session, user, &mut agent).await,
        Ok(Err(e)) => e.to_string(),
        Err(_) => "tempo esgotado".to_string(),
    };
    match tokio::time::timeout(WAIT, AgentClient::connect_pageant()).await {
        Ok(Ok(mut agent)) => authenticate_with_identities(session, user, &mut agent).await,
        Ok(Err(e)) => Err(other(format!(
            "agente SSH indisponível (OpenSSH: {pipe_error}; Pageant: {e}). \
             Inicie o serviço \u{201c}OpenSSH Authentication Agent\u{201d} ou o Pageant e carregue a chave."
        ))),
        Err(_) => Err(other("agente SSH indisponível: o Pageant não respondeu")),
    }
}

#[cfg(not(any(unix, windows)))]
async fn authenticate_with_agent(
    _session: &mut client::Handle<Client>,
    _user: &str,
) -> Result<bool, SshError> {
    Err(other("agente SSH ainda não suportado neste sistema"))
}

/// Sessão ao destino. `_hops` mantém vivas as sessões dos saltos: descartá-las derrubaria o túnel.
pub(crate) struct Connected {
    pub(crate) session: client::Handle<Client>,
    pub(crate) _hops: Vec<client::Handle<Client>>,
    /// Rotas dos túneis remotos da sessão ao destino (a do último salto).
    pub(crate) remotes: Arc<super::forward::RemoteRoutes>,
}

/// Conecta e autentica em cada salto e, por fim, no destino (túnel direct-tcpip entre eles).
pub(crate) async fn connect_and_auth(target: &Target) -> Result<Connected, SshError> {
    let hops: Vec<&Target> = target.via.iter().chain(std::iter::once(target)).collect();
    let mut kept: Vec<client::Handle<Client>> = Vec::new();
    let mut current: Option<client::Handle<Client>> = None;
    let mut last_remotes = Arc::new(super::forward::RemoteRoutes::default());
    for t in hops {
        let seen = Arc::new(Mutex::new(None));
        let remotes = Arc::new(super::forward::RemoteRoutes::default());
        last_remotes = remotes.clone();
        let handler = Client {
            known: t.known_fingerprint.clone(),
            seen: seen.clone(),
            remotes,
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
        remotes: last_remotes,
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
    Resize {
        cols: u32,
        rows: u32,
    },
    /// Fecha o túnel de índice `n` (os túneis da sessão, na ordem em que foram abertos).
    TunnelClose(usize),
    /// Reabre um túnel fechado ou que falhou.
    TunnelReopen(usize),
    /// Abre um túnel avulso: vale só para esta sessão (não é gravado na conexão).
    TunnelOpen(crate::model::Forward),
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
    /// Resultado de abrir os túneis (uma vez, logo após conectar).
    Forwards(Vec<super::forward::ForwardStatus>),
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

    // Os saltos precisam viver tanto quanto a sessão: ficam na tarefa abaixo.
    let Connected {
        session,
        _hops,
        remotes,
    } = conn;
    let session = Arc::new(session);
    let mut tunnels = super::forward::Tunnels::start(session.clone(), remotes, &t.forwards).await;
    let status = tunnels.status();
    if !status.is_empty() {
        let _ = out.send(Output::Forwards(status));
    }
    let (tx, mut rx) = mpsc::unbounded_channel::<Input>();
    tokio::spawn(async move {
        let _hops = _hops;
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
                    Some(Input::TunnelClose(i)) => {
                        if tunnels.close(i).await { let _ = out.send(Output::Forwards(tunnels.status())); }
                    }
                    Some(Input::TunnelOpen(f)) => {
                        tunnels.add(f, true).await;
                        let _ = out.send(Output::Forwards(tunnels.status()));
                    }
                    Some(Input::TunnelReopen(i)) => {
                        if tunnels.reopen(i).await { let _ = out.send(Output::Forwards(tunnels.status())); }
                    }
                    Some(Input::Close) | None => break CloseReason::Local,
                },
            }
        };
        let _ = session
            .disconnect(Disconnect::ByApplication, "", "en")
            .await;
        let _ = out.send(Output::Closed(reason));
    });
    Ok(tx)
}

#[cfg(test)]
mod interactive_tests {
    use super::*;

    fn item(p: &str) -> PromptItem {
        PromptItem {
            prompt: p.into(),
            echo: false,
        }
    }

    #[test]
    fn recognizes_ordinary_password_prompts() {
        for p in [
            "Password: ",
            "Password:",
            "alice@host's password: ",
            "Senha: ",
            "Enter your password",
            "PASSWORD",
        ] {
            assert!(looks_like_password(p), "{p:?} deveria ser senha");
        }
    }

    #[test]
    fn never_treats_codes_tokens_or_password_changes_as_the_account_password() {
        for p in [
            "Verification code: ",
            "One-time password (OTP): ",
            "Enter token: ",
            "Código de verificação: ",
            "Duo passcode or option (1-3): ",
            "New password: ",
            "Nova senha: ",
            "Retype new password: ",
            "(current) UNIX password: ",
            "Confirm password: ",
            "Enter password again: ",
            "",
        ] {
            assert!(!looks_like_password(p), "{p:?} NÃO é a senha da conta");
        }
    }

    #[test]
    fn auto_answers_only_when_every_prompt_is_the_password_and_it_was_not_tried() {
        let pw = Some("segredo");
        assert_eq!(
            auto_answers(&[item("Password: ")], pw, false),
            Some(vec!["segredo".into()])
        );
        // Já tentada: se o servidor pede de novo, a senha estava errada → pergunta ao usuário.
        assert_eq!(auto_answers(&[item("Password: ")], pw, true), None);
        // Sem senha guardada.
        assert_eq!(auto_answers(&[item("Password: ")], None, false), None);
        // Código: nunca recebe a senha.
        assert_eq!(
            auto_answers(&[item("Verification code: ")], pw, false),
            None
        );
        // Rodada mista: nada é automático (a senha não vai ao prompt errado).
        assert_eq!(
            auto_answers(
                &[item("Password: "), item("Verification code: ")],
                pw,
                false
            ),
            None
        );
        // Rodada vazia (só banner).
        assert_eq!(auto_answers(&[], pw, false), None);
    }
}

#[cfg(test)]
mod agent_path_tests {
    use super::*;

    #[test]
    fn windows_agent_pipe_follows_ssh_auth_sock_only_when_it_is_a_pipe() {
        assert_eq!(windows_agent_pipe(None), WINDOWS_OPENSSH_PIPE);
        assert_eq!(windows_agent_pipe(Some("")), WINDOWS_OPENSSH_PIPE);
        // Um socket Unix (WSL, Git Bash) não serve ao Windows nativo.
        assert_eq!(
            windows_agent_pipe(Some("/tmp/ssh-XXXX/agent.1")),
            WINDOWS_OPENSSH_PIPE
        );
        assert_eq!(
            windows_agent_pipe(Some(r"\\.\pipe\meu-agente")),
            r"\\.\pipe\meu-agente"
        );
    }
}
