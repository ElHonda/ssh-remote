use crate::import::apply;
use crate::import::merge::{MergeMode, MergeSummary};
use crate::model::{ImportReport, Node};
use crate::resolve::{self, Effective, FolderView};
use crate::sessions::{Prompts, Sessions};
use crate::ssh::session::{self, CloseReason, Input, Output, Prompter, SshError, Target};
use crate::target::{build_target, TargetError};
use crate::{store, vault::Vault};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;
use tokio::sync::{mpsc, oneshot};

#[derive(Default)]
pub struct AppState {
    vault: Mutex<Option<Vault>>,
    sessions: Arc<Sessions>,
    prompts: Arc<Prompts>,
}

/// Erro serializável para o frontend, com variantes tipadas para host key.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CmdError {
    HostKeyUnknown {
        host: String,
        port: u16,
        fingerprint: String,
    },
    HostKeyChanged {
        host: String,
        port: u16,
        expected: String,
        got: String,
    },
    PassphraseRequired {
        path: String,
    },
    VaultLocked,
    /// Credenciais recusadas: repetir sozinho só bloquearia a conta.
    AuthFailed,
    AuthCancelled,
    Message {
        message: String,
    },
}

impl From<SshError> for CmdError {
    fn from(e: SshError) -> Self {
        match e {
            SshError::HostKeyUnknown {
                host,
                port,
                fingerprint,
            } => CmdError::HostKeyUnknown {
                host,
                port,
                fingerprint,
            },
            SshError::HostKeyChanged {
                host,
                port,
                expected,
                got,
            } => CmdError::HostKeyChanged {
                host,
                port,
                expected,
                got,
            },
            SshError::PassphraseRequired { path } => CmdError::PassphraseRequired { path },
            SshError::AuthFailed => CmdError::AuthFailed,
            SshError::AuthCancelled => CmdError::AuthCancelled,
            other => CmdError::Message {
                message: other.to_string(),
            },
        }
    }
}

fn msg(e: impl std::fmt::Display) -> CmdError {
    CmdError::Message {
        message: e.to_string(),
    }
}

impl From<TargetError> for CmdError {
    fn from(e: TargetError) -> Self {
        match e {
            TargetError::VaultLocked => CmdError::VaultLocked,
            other => CmdError::Message {
                message: other.to_string(),
            },
        }
    }
}

/// Alvo de `conn_id` com os valores EFETIVOS (herança de pastas aplicada).
fn target_for(
    state: &AppState,
    conn_id: &str,
    passphrase: Option<String>,
) -> Result<Target, CmdError> {
    let conns = store::load_connections();
    let known_hosts = store::load_known_hosts();
    let guard = state.vault.lock().unwrap();
    build_target(
        &conns.roots,
        &known_hosts,
        guard.as_ref(),
        conn_id,
        passphrase,
    )
    .map_err(Into::into)
}

#[derive(Serialize)]
pub struct VaultStatus {
    exists: bool,
    unlocked: bool,
}

#[tauri::command]
pub fn vault_status(state: State<'_, AppState>) -> VaultStatus {
    VaultStatus {
        exists: store::data_dir().join("vault.json").exists(),
        unlocked: state.vault.lock().unwrap().is_some(),
    }
}

#[tauri::command]
pub fn vault_unlock(state: State<'_, AppState>, password: String) -> Result<(), CmdError> {
    let v = Vault::open(&store::data_dir().join("vault.json"), &password).map_err(msg)?;
    *state.vault.lock().unwrap() = Some(v);
    Ok(())
}

/// Salva (ou, com `password` vazio, remove) a senha de uma conexão no cofre.
#[tauri::command]
pub fn set_secret(
    state: State<'_, AppState>,
    id: String,
    password: Option<String>,
) -> Result<(), CmdError> {
    let mut guard = state.vault.lock().unwrap();
    let vault = guard.as_mut().ok_or(CmdError::VaultLocked)?;
    match password.filter(|p| !p.is_empty()) {
        Some(p) => vault.set_many(HashMap::from([(id, p)])).map_err(msg),
        None => vault.remove(&id).map_err(msg),
    }
}

/// Copia a senha guardada sob `from` para `to` (duplicar conexão/pasta). `false` = não havia senha.
#[tauri::command]
pub fn copy_secret(state: State<'_, AppState>, from: String, to: String) -> Result<bool, CmdError> {
    let mut guard = state.vault.lock().unwrap();
    let vault = guard.as_mut().ok_or(CmdError::VaultLocked)?;
    vault.copy(&from, &to).map_err(msg)
}

#[tauri::command]
pub fn has_secret(state: State<'_, AppState>, id: String) -> bool {
    state
        .vault
        .lock()
        .unwrap()
        .as_ref()
        .is_some_and(|v| v.get(&id).is_some())
}

#[tauri::command]
pub fn get_settings() -> store::Settings {
    store::load_settings()
}

#[tauri::command]
pub fn save_settings(settings: store::Settings) -> Result<(), CmdError> {
    store::save_settings(&settings).map_err(msg)
}

#[tauri::command]
pub fn list_connections() -> Vec<Node> {
    store::load_connections().roots
}

#[tauri::command]
pub fn save_connections(roots: Vec<Node>) -> Result<(), CmdError> {
    store::save_connections(&store::Connections { version: 1, roots }).map_err(msg)
}

/// Valores efetivos (com herança) de todas as conexões, por id.
#[tauri::command]
pub fn resolve_connections() -> HashMap<String, Effective> {
    resolve::effective_all(&store::load_connections().roots)
}

/// O que uma conexão colocada em `parent` (None = raiz) herdaria das pastas.
#[tauri::command]
pub fn folder_view(parent: Option<String>) -> Option<FolderView> {
    resolve::folder_view(&store::load_connections().roots, parent.as_deref())
}

#[derive(Serialize)]
pub struct ImportPreview {
    pub report: ImportReport,
    pub summary: MergeSummary,
    /// Há senhas a gravar e o cofre está bloqueado (a importação pediria o desbloqueio).
    pub needs_vault: bool,
}

fn read_xml(path: &str) -> Result<String, CmdError> {
    std::fs::read_to_string(path).map_err(msg)
}

/// Prévia: o que a importação faria, sem gravar nada.
#[tauri::command]
pub fn import_preview(
    state: State<'_, AppState>,
    path: String,
    master_password: Option<String>,
    mode: MergeMode,
) -> Result<ImportPreview, CmdError> {
    let xml = read_xml(&path)?;
    let existing = store::load_connections();
    let guard = state.vault.lock().unwrap();
    let current = |id: &str| guard.as_ref().and_then(|v| v.get(id)).map(str::to_string);
    let p = apply::prepare(
        &xml,
        master_password.as_deref(),
        mode,
        &existing.roots,
        &current,
    )
    .map_err(msg)?;
    Ok(ImportPreview {
        needs_vault: !p.plan.secrets.is_empty() && guard.is_none(),
        report: p.report,
        summary: p.plan.summary,
    })
}

/// Aplica a importação: senhas no cofre primeiro, depois a árvore (se o cofre falhar, nada muda).
#[tauri::command]
pub fn import_mremoteng(
    state: State<'_, AppState>,
    path: String,
    master_password: Option<String>,
    mode: MergeMode,
) -> Result<ImportPreview, CmdError> {
    let xml = read_xml(&path)?;
    let existing = store::load_connections();
    let mut guard = state.vault.lock().unwrap();
    let current = |id: &str| guard.as_ref().and_then(|v| v.get(id)).map(str::to_string);
    let p = apply::prepare(
        &xml,
        master_password.as_deref(),
        mode,
        &existing.roots,
        &current,
    )
    .map_err(msg)?;
    apply::commit_secrets(&p.plan, guard.as_mut()).map_err(|e| match e {
        apply::ApplyError::VaultLocked => CmdError::VaultLocked,
        apply::ApplyError::Vault(m) => msg(m),
    })?;
    store::save_connections(&store::Connections {
        version: existing.version.max(1),
        roots: p.plan.roots.clone(),
    })
    .map_err(msg)?;
    Ok(ImportPreview {
        needs_vault: false,
        report: p.report,
        summary: p.plan.summary,
    })
}

/// Layout das abas/painéis (serializado pelo dockview). Guarda só ids de conexão, nunca segredos.
#[tauri::command]
pub fn save_workspace(layout: serde_json::Value) -> Result<(), CmdError> {
    store::save_workspace(&layout).map_err(msg)
}

#[tauri::command]
pub fn load_workspace() -> Option<serde_json::Value> {
    store::load_workspace()
}

#[tauri::command]
pub fn trust_host(host: String, port: u16, fingerprint: String) -> Result<(), CmdError> {
    store::trust_host(&host, port, &fingerprint).map_err(msg)
}

/// Quanto tempo o usuário tem para responder a uma pergunta do servidor (keyboard-interactive).
const PROMPT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

/// Pergunta do servidor entregue ao frontend (que responde com `session_answer`).
#[derive(Serialize)]
pub struct PromptEvent {
    id: String,
    #[serde(flatten)]
    request: session::PromptRequest,
}

/// Monta o `Prompter`: manda a pergunta pelo canal, espera a resposta (ou o tempo esgotar).
fn make_prompter(state: &AppState, on_prompt: Channel<PromptEvent>) -> Prompter {
    let registry = state.prompts.clone();
    Prompter(Arc::new(move |request| {
        let registry = registry.clone();
        let on_prompt = on_prompt.clone();
        Box::pin(async move {
            let id = uuid::Uuid::new_v4().to_string();
            let (tx, rx) = oneshot::channel();
            registry.insert(id.clone(), tx);
            if on_prompt
                .send(PromptEvent {
                    id: id.clone(),
                    request,
                })
                .is_err()
            {
                registry.forget(&id);
                return None;
            }
            match tokio::time::timeout(PROMPT_TIMEOUT, rx).await {
                Ok(Ok(answers)) => answers,
                _ => {
                    registry.forget(&id);
                    None
                }
            }
        })
    }))
}

/// Resposta do usuário a uma pergunta do servidor; `answers: null` = cancelou.
#[tauri::command]
pub fn session_answer(state: State<'_, AppState>, prompt_id: String, answers: Option<Vec<String>>) {
    state.prompts.answer(&prompt_id, answers);
}

/// Teste de conexão somente leitura: autentica e desconecta; nunca executa comandos.
#[tauri::command]
pub async fn test_connection(
    state: State<'_, AppState>,
    id: String,
    passphrase: Option<String>,
    on_prompt: Channel<PromptEvent>,
) -> Result<(), CmdError> {
    let target =
        target_for(&state, &id, passphrase)?.with_prompter(make_prompter(&state, on_prompt));
    session::probe(&target).await.map_err(Into::into)
}

/// Motivo do fim da sessão, como o frontend recebe.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum CloseInfo {
    Exited { code: u32 },
    Dropped { message: String },
    Local,
}

impl From<CloseReason> for CloseInfo {
    fn from(r: CloseReason) -> Self {
        match r {
            CloseReason::Exited(code) => CloseInfo::Exited { code },
            CloseReason::Dropped(message) => CloseInfo::Dropped { message },
            CloseReason::Local => CloseInfo::Local,
        }
    }
}

// Os parâmetros espelham o contrato de IPC com o frontend.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn session_open(
    state: State<'_, AppState>,
    id: String,
    session_id: String,
    cols: u32,
    rows: u32,
    passphrase: Option<String>,
    on_output: Channel<InvokeResponseBody>,
    on_close: Channel<CloseInfo>,
    on_prompt: Channel<PromptEvent>,
) -> Result<(), CmdError> {
    let target =
        target_for(&state, &id, passphrase)?.with_prompter(make_prompter(&state, on_prompt));
    let (otx, mut orx) = mpsc::unbounded_channel::<Output>();
    let tx = session::open_shell(target, cols, rows, otx).await?;
    state.sessions.insert(session_id.clone(), tx);
    let registry = state.sessions.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(o) = orx.recv().await {
            match o {
                Output::Data(d) => {
                    let _ = on_output.send(InvokeResponseBody::Raw(d));
                }
                Output::Closed(r) => {
                    // Sessão encerrada por qualquer motivo: libera o id (não acumula no registro).
                    registry.remove(&session_id);
                    let _ = on_close.send(r.into());
                    break;
                }
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub fn session_write(state: State<'_, AppState>, session_id: String, data: Vec<u8>) {
    state.sessions.send(&session_id, Input::Data(data));
}

#[tauri::command]
pub fn session_resize(state: State<'_, AppState>, session_id: String, cols: u32, rows: u32) {
    state
        .sessions
        .send(&session_id, Input::Resize { cols, rows });
}

#[tauri::command]
pub fn session_close(state: State<'_, AppState>, session_id: String) {
    state.sessions.send(&session_id, Input::Close);
    state.sessions.remove(&session_id);
}
