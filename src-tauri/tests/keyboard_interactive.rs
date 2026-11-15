//! Autenticação keyboard-interactive contra um servidor SSH **em processo** (russh::server) que faz
//! as perguntas de um login com 2FA: senha e depois o código. Nada de rede externa nem de PAM.

use russh::keys::{ssh_key, HashAlg, PrivateKey};
use russh::server::{self, Auth as SAuth, Response};
use ssh_remote_lib::ssh::session::{
    probe, Auth, Keepalive, PromptFuture, PromptItem, PromptRequest, Prompter, SshError, Target,
};
use std::borrow::Cow;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const PASSWORD: &str = "s3nha";
const CODE: &str = "123456";

/// Como o servidor de teste pergunta.
#[derive(Clone, Copy, PartialEq)]
enum Flow {
    /// Rodada 1: "Password: ". Rodada 2: "Verification code: ". (O caso comum de 2FA com PAM.)
    PasswordThenCode,
    /// Uma rodada só, com os dois prompts juntos.
    BothAtOnce,
    /// Só pede o código (sem senha).
    CodeOnly,
    /// Pede a senha de novo depois de errar, sem fim (servidor mal comportado).
    EndlessRounds,
}

struct TwoFactorServer {
    flow: Flow,
    round: usize,
    got: Vec<String>,
}

fn prompt(text: &'static str, echo: bool) -> (Cow<'static, str>, bool) {
    (Cow::Borrowed(text), echo)
}

fn partial(prompts: Vec<(Cow<'static, str>, bool)>) -> SAuth {
    SAuth::Partial {
        name: Cow::Borrowed("Autenticação"),
        instructions: Cow::Borrowed("Informe os dados"),
        prompts: Cow::Owned(prompts),
    }
}

impl server::Handler for TwoFactorServer {
    type Error = russh::Error;

    async fn auth_keyboard_interactive(
        &mut self,
        _user: &str,
        _submethods: &str,
        response: Option<Response<'_>>,
    ) -> Result<SAuth, Self::Error> {
        if let Some(r) = response {
            self.got
                .extend(r.map(|b| String::from_utf8_lossy(&b).into_owned()));
        }
        let round = self.round;
        self.round += 1;
        Ok(match (self.flow, round) {
            (Flow::PasswordThenCode, 0) => partial(vec![prompt("Password: ", false)]),
            (Flow::PasswordThenCode, 1) if self.got == [PASSWORD] => {
                partial(vec![prompt("Verification code: ", true)])
            }
            (Flow::PasswordThenCode, 2) if self.got == [PASSWORD, CODE] => SAuth::Accept,
            (Flow::BothAtOnce, 0) => partial(vec![
                prompt("Password: ", false),
                prompt("Verification code: ", true),
            ]),
            (Flow::BothAtOnce, 1) if self.got == [PASSWORD, CODE] => SAuth::Accept,
            (Flow::CodeOnly, 0) => partial(vec![prompt("One-time code: ", true)]),
            (Flow::CodeOnly, 1) if self.got == [CODE] => SAuth::Accept,
            (Flow::EndlessRounds, _) => partial(vec![prompt("Password: ", false)]),
            _ => SAuth::reject(),
        })
    }
}

/// Sobe o servidor numa porta livre e devolve (porta, fingerprint SHA-256 da chave do servidor).
async fn start(flow: Flow) -> (u16, String) {
    let key = PrivateKey::random(&mut rand::rng(), ssh_key::Algorithm::Ed25519).unwrap();
    let fingerprint = key.public_key().fingerprint(HashAlg::Sha256).to_string();
    let config = server::Config {
        inactivity_timeout: None,
        auth_rejection_time: Duration::from_millis(1),
        auth_rejection_time_initial: Some(Duration::from_millis(1)),
        keys: vec![key],
        ..Default::default()
    };
    let config = Arc::new(config);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        loop {
            let Ok((socket, _)) = listener.accept().await else {
                break;
            };
            let config = config.clone();
            tokio::spawn(async move {
                let handler = TwoFactorServer {
                    flow,
                    round: 0,
                    got: vec![],
                };
                if let Ok(running) = server::run_stream(config, socket, handler).await {
                    let _ = running.await;
                }
            });
        }
    });
    (port, fingerprint)
}

fn target(
    port: u16,
    fingerprint: String,
    password: Option<&str>,
    prompter: Option<Prompter>,
) -> Target {
    Target {
        host: "127.0.0.1".into(),
        port,
        user: "alice".into(),
        auth: Auth::Interactive {
            password: password.map(str::to_string),
            prompter,
        },
        known_fingerprint: Some(fingerprint),
        via: vec![],
        keepalive: Keepalive::default(),
        forwards: vec![],
    }
}

/// Um `Prompter` que registra o que foi perguntado e responde com `answer`.
fn recording(
    answer: impl Fn(&PromptRequest) -> Option<Vec<String>> + Send + Sync + 'static,
) -> (Prompter, Arc<Mutex<Vec<PromptRequest>>>) {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    let p = Prompter(Arc::new(move |req: PromptRequest| -> PromptFuture {
        let a = answer(&req);
        log.lock().unwrap().push(req);
        Box::pin(async move { a })
    }));
    (p, seen)
}

fn code_answer(req: &PromptRequest) -> Option<Vec<String>> {
    Some(
        req.prompts
            .iter()
            .map(|p| {
                if p.prompt.contains("ode") {
                    CODE.to_string()
                } else {
                    PASSWORD.to_string()
                }
            })
            .collect(),
    )
}

#[tokio::test]
async fn stored_password_answers_itself_and_only_the_code_is_asked() {
    let (port, fp) = start(Flow::PasswordThenCode).await;
    let (p, seen) = recording(code_answer);
    let r = probe(&target(port, fp, Some(PASSWORD), Some(p))).await;
    assert_eq!(r, Ok(()));
    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 1, "o usuário só foi incomodado uma vez");
    assert_eq!(
        seen[0].prompts,
        vec![PromptItem {
            prompt: "Verification code: ".into(),
            echo: true
        }]
    );
    assert_eq!(
        (seen[0].host.as_str(), seen[0].user.as_str()),
        ("127.0.0.1", "alice")
    );
}

#[tokio::test]
async fn without_a_stored_password_everything_is_asked_in_order() {
    let (port, fp) = start(Flow::PasswordThenCode).await;
    let (p, seen) = recording(code_answer);
    assert_eq!(probe(&target(port, fp, None, Some(p))).await, Ok(()));
    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 2);
    assert!(!seen[0].prompts[0].echo, "senha: oculta");
    assert!(seen[1].prompts[0].echo, "código de uso único: visível");
}

#[tokio::test]
async fn mixed_round_is_not_auto_answered_and_both_fields_go_to_the_user() {
    let (port, fp) = start(Flow::BothAtOnce).await;
    let (p, seen) = recording(code_answer);
    assert_eq!(
        probe(&target(port, fp, Some(PASSWORD), Some(p))).await,
        Ok(())
    );
    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 1);
    assert_eq!(
        seen[0].prompts.len(),
        2,
        "senha + código na mesma rodada: tudo vai ao usuário"
    );
}

#[tokio::test]
async fn code_only_servers_work_even_with_a_stored_password() {
    let (port, fp) = start(Flow::CodeOnly).await;
    let (p, seen) = recording(code_answer);
    assert_eq!(
        probe(&target(port, fp, Some(PASSWORD), Some(p))).await,
        Ok(())
    );
    assert_eq!(
        seen.lock().unwrap().len(),
        1,
        "\"One-time code\" não é tratado como senha"
    );
}

#[tokio::test]
async fn wrong_code_is_an_auth_failure() {
    let (port, fp) = start(Flow::PasswordThenCode).await;
    let (p, _) = recording(|_| Some(vec!["000000".into()]));
    assert_eq!(
        probe(&target(port, fp, Some(PASSWORD), Some(p))).await,
        Err(SshError::AuthFailed)
    );
}

#[tokio::test]
async fn wrong_stored_password_fails_without_retrying_the_same_password() {
    let (port, fp) = start(Flow::PasswordThenCode).await;
    let (p, seen) = recording(|_| Some(vec!["qualquer".into()]));
    // A senha guardada está errada: o servidor rejeita na rodada 2 e a conta é de falha.
    assert_eq!(
        probe(&target(port, fp, Some("errada"), Some(p))).await,
        Err(SshError::AuthFailed)
    );
    assert!(seen.lock().unwrap().len() <= 1);
}

#[tokio::test]
async fn cancelling_the_prompt_aborts_with_a_clear_message() {
    let (port, fp) = start(Flow::PasswordThenCode).await;
    let (p, _) = recording(|_| None);
    let r = probe(&target(port, fp, None, Some(p))).await;
    assert_eq!(r, Err(SshError::AuthCancelled));
}

#[tokio::test]
async fn no_prompter_and_a_non_password_prompt_explains_why() {
    let (port, fp) = start(Flow::CodeOnly).await;
    let r = probe(&target(port, fp, Some(PASSWORD), None)).await;
    assert!(
        matches!(&r, Err(SshError::Other(m)) if m.contains("não há como perguntar")),
        "{r:?}"
    );
}

#[tokio::test]
async fn incomplete_answers_are_rejected_before_being_sent() {
    let (port, fp) = start(Flow::BothAtOnce).await;
    let (p, _) = recording(|_| Some(vec!["so-uma".into()]));
    let r = probe(&target(port, fp, None, Some(p))).await;
    assert!(
        matches!(&r, Err(SshError::Other(m)) if m.contains("incompletas")),
        "{r:?}"
    );
}

#[tokio::test]
async fn a_server_that_never_stops_asking_is_cut_off() {
    let (port, fp) = start(Flow::EndlessRounds).await;
    let (p, seen) = recording(|_| Some(vec!["x".into()]));
    let r = probe(&target(port, fp, None, Some(p))).await;
    assert!(
        matches!(&r, Err(SshError::Other(m)) if m.contains("perguntas demais")),
        "{r:?}"
    );
    assert!(seen.lock().unwrap().len() <= 8);
}

#[tokio::test]
async fn the_prompter_reaches_interactive_jump_hosts_too() {
    let (port, fp) = start(Flow::CodeOnly).await;
    let hop = target(port, fp.clone(), None, None);
    let mut dest = target(port, fp, None, None);
    dest.via = vec![hop];
    let (p, _) = recording(code_answer);
    let dest = dest.with_prompter(p);
    for t in dest.via.iter().chain(std::iter::once(&dest)) {
        assert!(matches!(
            &t.auth,
            Auth::Interactive {
                prompter: Some(_),
                ..
            }
        ));
    }
}
