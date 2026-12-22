use crate::files::{self, CopyProgress, CopySummary, Endpoint, Existing};
use crate::import::apply;
use crate::import::merge::{plan_merge, MergeMode, MergePlan, MergeSummary};
use crate::import::{native, sshconfig};
use crate::keystore::{auto_unlock, AutoUnlock, OsStore, SecretStore};
use crate::model::{Forward, ImportReport, Node};
use crate::resolve::{self, Effective, FolderView};
use crate::session_log::{self, LogFormat, LogSpec, SessionLog};
use crate::sessions::{Prompts, Sessions};
use crate::ssh::forward::ForwardStatus;
use crate::ssh::session::{self, CloseReason, Input, Output, Prompter, SshError, Target};
use crate::ssh::sftp::{Entry, Sftp};
use crate::target::{build_target, TargetError};
use crate::{store, vault::Vault};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;
use tokio::sync::{mpsc, oneshot};

pub struct AppState {
    vault: Mutex<Option<Vault>>,
    sessions: Arc<Sessions>,
    prompts: Arc<Prompts>,
    /// Sessões SFTP abertas (painel de arquivos), por id.
    sftps: Mutex<HashMap<String, Arc<Sftp>>>,
    /// Arquivos remotos abertos para edição (baixados numa pasta temporária), por id.
    edits: Mutex<HashMap<String, crate::edit::EditSession>>,
    /// Transferências em andamento: marcar o sinalizador cancela.
    transfers: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Onde a senha mestra pode ser lembrada (o cofre do sistema; nos testes, um repositório falso).
    keystore: Arc<dyn SecretStore>,
    /// Há uma senha mestra guardada no cofre do sistema? (Só se sabe depois do desbloqueio automático.)
    remembered: AtomicBool,
}

impl Default for AppState {
    fn default() -> Self {
        Self::with_keystore(Arc::new(OsStore))
    }
}

impl AppState {
    pub fn with_keystore(keystore: Arc<dyn SecretStore>) -> Self {
        Self {
            vault: Mutex::default(),
            sessions: Arc::default(),
            prompts: Arc::default(),
            sftps: Mutex::default(),
            edits: Mutex::default(),
            transfers: Mutex::default(),
            keystore,
            remembered: AtomicBool::new(false),
        }
    }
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
    /// A senha mestra está guardada no cofre do sistema (abre o cofre sozinha na próxima vez).
    remembered: bool,
}

#[tauri::command]
pub fn vault_status(state: State<'_, AppState>) -> VaultStatus {
    VaultStatus {
        exists: store::data_dir().join("vault.json").exists(),
        unlocked: state.vault.lock().unwrap().is_some(),
        remembered: state.remembered.load(Ordering::Relaxed),
    }
}

/// O que o desbloqueio informa além de "abriu": se o pedido de lembrar a senha falhou.
#[derive(Serialize, Default)]
pub struct UnlockOutcome {
    remember_error: Option<String>,
}

/// Abre (ou cria) o cofre. Com `remember`, guarda a senha mestra no cofre do sistema para abrir
/// sozinho nas próximas vezes; se o sistema recusar, o cofre abre do mesmo jeito e o motivo é devolvido.
#[tauri::command]
pub fn vault_unlock(
    state: State<'_, AppState>,
    password: String,
    remember: Option<bool>,
) -> Result<UnlockOutcome, CmdError> {
    let v = Vault::open(&store::data_dir().join("vault.json"), &password).map_err(msg)?;
    *state.vault.lock().unwrap() = Some(v);
    let mut outcome = UnlockOutcome::default();
    if remember == Some(true) {
        match state.keystore.set(&password) {
            Ok(()) => state.remembered.store(true, Ordering::Relaxed),
            Err(e) => outcome.remember_error = Some(e),
        }
    }
    Ok(outcome)
}

#[derive(Serialize, Default)]
pub struct AutoUnlockResult {
    unlocked: bool,
    /// Aviso para o usuário (senha lembrada que não serve mais, cofre do sistema indisponível).
    notice: Option<String>,
}

/// Na abertura do app: tenta abrir o cofre com a senha lembrada no cofre do sistema.
#[tauri::command]
pub fn vault_auto_unlock(state: State<'_, AppState>) -> AutoUnlockResult {
    if state.vault.lock().unwrap().is_some() {
        return AutoUnlockResult {
            unlocked: true,
            notice: None,
        };
    }
    match auto_unlock(
        state.keystore.as_ref(),
        &store::data_dir().join("vault.json"),
    ) {
        AutoUnlock::Unlocked(v) => {
            *state.vault.lock().unwrap() = Some(v);
            state.remembered.store(true, Ordering::Relaxed);
            AutoUnlockResult {
                unlocked: true,
                notice: None,
            }
        }
        AutoUnlock::NothingSaved => AutoUnlockResult::default(),
        AutoUnlock::Stale => {
            state.remembered.store(false, Ordering::Relaxed);
            AutoUnlockResult {
                unlocked: false,
                notice: Some("A senha lembrada não abre mais o cofre e foi esquecida. Digite a senha mestra.".into()),
            }
        }
        AutoUnlock::Unavailable(e) => AutoUnlockResult {
            unlocked: false,
            notice: Some(format!(
                "Não foi possível ler a senha do cofre do sistema: {e}"
            )),
        },
    }
}

/// Esquece a senha mestra guardada no cofre do sistema (o cofre de senhas continua como está).
#[tauri::command]
pub fn vault_forget(state: State<'_, AppState>) -> Result<(), CmdError> {
    state.keystore.delete().map_err(msg)?;
    state.remembered.store(false, Ordering::Relaxed);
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

/// Grava um texto escolhido pelo usuário (exportação de comandos). Só ações explícitas chegam aqui.
#[tauri::command]
pub fn save_text_file(path: String, text: String) -> Result<(), CmdError> {
    std::fs::write(path, text).map_err(msg)
}

/// Lê um texto (até 5 MB) escolhido pelo usuário (importação de comandos).
#[tauri::command]
pub fn load_text_file(path: String) -> Result<String, CmdError> {
    let meta = std::fs::metadata(&path).map_err(msg)?;
    if !meta.is_file() || meta.len() > 5 * 1024 * 1024 {
        return Err(msg("Arquivo inválido ou grande demais (máximo 5 MB)"));
    }
    std::fs::read_to_string(&path).map_err(|_| msg("O arquivo não é um texto UTF-8 válido"))
}

/// Lê um arquivo de texto (.sh) escolhido pelo usuário para preencher o script de inicialização.
/// Só devolve o texto (que aparece no formulário para revisão): nada é executado nem salvo aqui.
#[tauri::command]
pub fn read_script_file(path: String) -> Result<String, CmdError> {
    const MAX_BYTES: u64 = 64 * 1024;
    let meta = std::fs::metadata(&path).map_err(msg)?;
    if !meta.is_file() {
        return Err(msg("Escolha um arquivo"));
    }
    if meta.len() > MAX_BYTES {
        return Err(msg(
            "O arquivo é grande demais para ser um script de inicialização (máximo 64 KB)",
        ));
    }
    let text =
        std::fs::read_to_string(&path).map_err(|_| msg("O arquivo não é um texto UTF-8 válido"))?;
    Ok(script_from_file(&text))
}

/// Normaliza o conteúdo de um .sh: fim de linha do Windows e a linha `#!` (que só serve ao sistema).
pub fn script_from_file(text: &str) -> String {
    let text = text
        .strip_prefix('\u{feff}')
        .unwrap_or(text)
        .replace("\r\n", "\n");
    let mut lines = text.lines();
    let first = lines.next();
    let rest: Vec<&str> = match first {
        Some(l) if l.starts_with("#!") => lines.collect(),
        Some(l) => std::iter::once(l).chain(lines).collect(),
        None => vec![],
    };
    rest.join("\n").trim_end().to_string()
}

#[cfg(test)]
mod script_file_tests {
    use super::script_from_file;

    #[test]
    fn drops_shebang_bom_and_windows_line_endings() {
        assert_eq!(
            script_from_file("\u{feff}#!/bin/bash\r\ncd /srv\r\nls\r\n\r\n"),
            "cd /srv\nls"
        );
        assert_eq!(script_from_file("echo a\necho b\n"), "echo a\necho b");
        assert_eq!(script_from_file("#!/bin/sh\n"), "");
        assert_eq!(script_from_file(""), "");
        // Comentário comum que não é shebang fica.
        assert_eq!(script_from_file("# nota\nls"), "# nota\nls");
    }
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

/// Histórico de comandos (assistente de comandos), do arquivo local.
#[tauri::command]
pub fn load_history() -> crate::history::History {
    store::load_history()
}

/// Grava o histórico inteiro (com os limites aplicados). Só neste computador.
#[tauri::command]
pub fn save_history(history: crate::history::History) -> Result<(), CmdError> {
    store::save_history(&crate::history::sanitize(history)).map_err(msg)
}

/// Apaga o arquivo do histórico.
#[tauri::command]
pub fn clear_history() -> Result<(), CmdError> {
    store::clear_history().map_err(msg)
}

#[tauri::command]
pub fn list_snippets() -> Vec<crate::snippets::Snippet> {
    store::load_snippets()
}

/// Grava a lista inteira de snippets (validada: nomes, comandos, limites e ids únicos).
#[tauri::command]
pub fn save_snippets(snippets: Vec<crate::snippets::Snippet>) -> Result<(), CmdError> {
    let clean = crate::snippets::validate(snippets).map_err(msg)?;
    store::save_snippets(&clean).map_err(msg)
}

/// Exporta as conexões (todas, ou só `node_id` com o que há dentro) para um arquivo JSON, **sem senhas**.
#[tauri::command]
pub fn export_connections(
    path: String,
    node_id: Option<String>,
) -> Result<native::Counts, CmdError> {
    let roots = store::load_connections().roots;
    let (json, counts) = native::export(&roots, node_id.as_deref()).map_err(msg)?;
    std::fs::write(&path, json).map_err(msg)?;
    Ok(counts)
}

fn native_plan(path: &str, mode: MergeMode) -> Result<(ImportReport, MergePlan, u32), CmdError> {
    let (imported, scripts) = native::load_counting(std::path::Path::new(path)).map_err(msg)?;
    let existing = store::load_connections();
    let plan = plan_merge(&existing.roots, &imported, &HashMap::new(), mode, &|_| None);
    let mut report = ImportReport {
        imported: native::count(&imported).connections,
        ..Default::default()
    };
    if scripts > 0 {
        report.warnings.push(format!(
            "{scripts} script(s) de inicialização do arquivo foram ignorados por segurança: um arquivo importado nunca traz comandos para o app digitar nos seus servidores. Reescreva-os na conexão ou na pasta."
        ));
    }
    Ok((report, plan, existing.version))
}

/// Prévia da importação de um arquivo exportado pelo próprio app.
#[tauri::command]
pub fn import_native_preview(path: String, mode: MergeMode) -> Result<ImportPreview, CmdError> {
    let (report, plan, _) = native_plan(&path, mode)?;
    Ok(ImportPreview {
        needs_vault: false,
        report,
        summary: plan.summary,
    })
}

/// Aplica a importação (sem senhas: o cofre não é tocado).
#[tauri::command]
pub fn import_native(path: String, mode: MergeMode) -> Result<ImportPreview, CmdError> {
    let (report, plan, version) = native_plan(&path, mode)?;
    store::save_connections(&store::Connections {
        version: version.max(1),
        roots: plan.roots.clone(),
    })
    .map_err(msg)?;
    Ok(ImportPreview {
        needs_vault: false,
        report,
        summary: plan.summary,
    })
}

/// Caminho do `~/.ssh/config`, se existir (ponto de partida do seletor de arquivos).
#[tauri::command]
pub fn default_ssh_config_path() -> Option<String> {
    let p = dirs::home_dir()?.join(".ssh").join("config");
    p.is_file().then(|| p.to_string_lossy().into_owned())
}

fn sshconfig_plan(path: &str, mode: MergeMode) -> Result<(ImportReport, MergePlan, u32), CmdError> {
    let imp = sshconfig::load_from_path(std::path::Path::new(path)).map_err(msg)?;
    let existing = store::load_connections();
    let plan = plan_merge(&existing.roots, &imp.roots, &HashMap::new(), mode, &|_| {
        None
    });
    Ok((imp.report, plan, existing.version))
}

/// Prévia da importação do `ssh_config`: o que mudaria, sem gravar nada.
#[tauri::command]
pub fn import_sshconfig_preview(path: String, mode: MergeMode) -> Result<ImportPreview, CmdError> {
    let (report, plan, _) = sshconfig_plan(&path, mode)?;
    Ok(ImportPreview {
        needs_vault: false,
        report,
        summary: plan.summary,
    })
}

/// Aplica a importação do `ssh_config` (não há senhas: o cofre não é tocado).
#[tauri::command]
pub fn import_sshconfig(path: String, mode: MergeMode) -> Result<ImportPreview, CmdError> {
    let (report, plan, version) = sshconfig_plan(&path, mode)?;
    store::save_connections(&store::Connections {
        version: version.max(1),
        roots: plan.roots.clone(),
    })
    .map_err(msg)?;
    Ok(ImportPreview {
        needs_vault: false,
        report,
        summary: plan.summary,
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

/// Id reservado do terminal local (não é uma conexão salva).
pub const LOCAL_SHELL_ID: &str = "local:shell";

/// O que abrir num PTY local: o terminal local (id reservado) ou uma conexão do tipo WSL. `None` = é SSH.
fn local_launch(
    id: &str,
) -> Result<
    Option<(
        crate::local_pty::LocalSpec,
        Option<crate::model::Connection>,
    )>,
    CmdError,
> {
    if id == LOCAL_SHELL_ID {
        return Ok(Some((crate::local_pty::default_shell(), None)));
    }
    let conns = store::load_connections();
    let Some((c, _)) = resolve::find_with_path(&conns.roots, id) else {
        return Ok(None);
    };
    if c.protocol != crate::model::Protocol::Wsl {
        return Ok(None);
    }
    if !cfg!(windows) {
        return Err(msg("o WSL só existe no Windows"));
    }
    let distro = c.host.trim();
    let args = crate::wsl::shell_args(distro)
        .ok_or_else(|| msg(format!("{}: nome de distribuição inválido", c.name)))?;
    let spec = crate::local_pty::LocalSpec {
        program: "wsl.exe".into(),
        args,
        label: format!("WSL: {distro}"),
    };
    Ok(Some((spec, Some(c.clone()))))
}

/// Distribuições do WSL (só leitura: `wsl.exe -l -v`). Fora do Windows volta «indisponível».
#[tauri::command]
pub async fn wsl_distros() -> crate::wsl::WslInfo {
    crate::wsl::discover().await
}

/// O shell que o «Terminal local» abre neste sistema (para o menu e a aba).
#[derive(Serialize)]
pub struct LocalShellInfo {
    pub id: &'static str,
    pub label: String,
    /// `windows`, `macos` ou `linux`: o frontend ajusta o texto do menu.
    pub os: &'static str,
}

#[tauri::command]
pub fn local_shell_info() -> LocalShellInfo {
    LocalShellInfo {
        id: LOCAL_SHELL_ID,
        label: crate::local_pty::default_shell().label,
        os: if cfg!(windows) {
            "windows"
        } else if cfg!(target_os = "macos") {
            "macos"
        } else {
            "linux"
        },
    }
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
    on_forward: Channel<Vec<ForwardStatus>>,
) -> Result<Option<String>, CmdError> {
    let (otx, mut orx) = mpsc::unbounded_channel::<Output>();
    let (tx, log) = if let Some((spec, conn)) = local_launch(&id)? {
        // Terminal local ou distro WSL: sem host remoto, senha nem túneis; só o shell escolhido ao abrir a aba.
        let tx = crate::local_pty::open_local(&spec, cols, rows, otx)?;
        (tx, start_local_log(&spec, conn.as_ref()).await)
    } else {
        let target =
            target_for(&state, &id, passphrase)?.with_prompter(make_prompter(&state, on_prompt));
        let tx = session::open_shell(target.clone(), cols, rows, otx).await?;
        (tx, start_session_log(&id, &target).await)
    };
    state.sessions.insert(session_id.clone(), tx);
    let log_path = log.as_ref().map(|l| l.path.to_string_lossy().into_owned());
    let registry = state.sessions.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(o) = orx.recv().await {
            match o {
                Output::Data(d) => {
                    if let Some(l) = &log {
                        l.write(&d);
                    }
                    let _ = on_output.send(InvokeResponseBody::Raw(d));
                }
                Output::Forwards(f) => {
                    let _ = on_forward.send(f);
                }
                Output::Closed(r) => {
                    if let Some(l) = &log {
                        l.close(&close_reason_text(&r));
                    }
                    // Sessão encerrada por qualquer motivo: libera o id (não acumula no registro).
                    registry.remove(&session_id);
                    let _ = on_close.send(r.into());
                    break;
                }
            }
        }
    });
    Ok(log_path)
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

/// Fecha um túnel da sessão (a lista atualizada volta pelo canal de túneis do `session_open`).
#[tauri::command]
pub fn session_tunnel_close(state: State<'_, AppState>, session_id: String, index: usize) {
    state.sessions.send(&session_id, Input::TunnelClose(index));
}

/// Abre um túnel avulso na sessão (não é gravado na conexão). Um túnel inválido ou com a porta ocupada aparece
/// na lista com o erro, como os salvos.
#[tauri::command]
pub fn session_tunnel_open(state: State<'_, AppState>, session_id: String, forward: Forward) {
    state.sessions.send(&session_id, Input::TunnelOpen(forward));
}

/// Reabre um túnel fechado ou que falhou.
#[tauri::command]
pub fn session_tunnel_reopen(state: State<'_, AppState>, session_id: String, index: usize) {
    state.sessions.send(&session_id, Input::TunnelReopen(index));
}

#[tauri::command]
pub fn session_close(state: State<'_, AppState>, session_id: String) {
    state.sessions.send(&session_id, Input::Close);
    state.sessions.remove(&session_id);
}

// ---------------------------------------------------------------------------------------------
// SFTP (painel de arquivos). Tudo por ação explícita do usuário; o app nunca executa comandos.
// ---------------------------------------------------------------------------------------------

fn sftp_of(state: &AppState, id: &str) -> Result<Arc<Sftp>, CmdError> {
    state
        .sftps
        .lock()
        .unwrap()
        .get(id)
        .cloned()
        .ok_or_else(|| CmdError::Message {
            message: "sessão de arquivos encerrada".into(),
        })
}

/// Abre uma sessão SFTP para a conexão `id` e devolve a pasta inicial do usuário.
#[tauri::command]
pub async fn sftp_open(
    state: State<'_, AppState>,
    id: String,
    sftp_id: String,
    passphrase: Option<String>,
    on_prompt: Channel<PromptEvent>,
) -> Result<String, CmdError> {
    let target =
        target_for(&state, &id, passphrase)?.with_prompter(make_prompter(&state, on_prompt));
    let sftp = Arc::new(Sftp::open(&target).await?);
    let home = sftp.home().await?;
    state.sftps.lock().unwrap().insert(sftp_id, sftp);
    Ok(home)
}

#[tauri::command]
pub async fn sftp_list(
    state: State<'_, AppState>,
    sftp_id: String,
    path: String,
) -> Result<Vec<Entry>, CmdError> {
    Ok(sftp_of(&state, &sftp_id)?.list(&path).await?)
}

/// Caminho absoluto e normalizado (o servidor resolve `..`, `~` e links).
#[tauri::command]
pub async fn sftp_resolve(
    state: State<'_, AppState>,
    sftp_id: String,
    path: String,
) -> Result<String, CmdError> {
    Ok(sftp_of(&state, &sftp_id)?.resolve(&path).await?)
}

#[tauri::command]
pub async fn sftp_mkdir(
    state: State<'_, AppState>,
    sftp_id: String,
    dir: String,
    name: String,
) -> Result<(), CmdError> {
    if !crate::ssh::sftp::is_plain_name(&name) {
        return Err(msg("nome inválido"));
    }
    let path = crate::ssh::sftp::join(&dir, &name);
    Ok(sftp_of(&state, &sftp_id)?.mkdir(&path).await?)
}

#[tauri::command]
pub async fn sftp_rename(
    state: State<'_, AppState>,
    sftp_id: String,
    dir: String,
    from: String,
    to: String,
) -> Result<(), CmdError> {
    if !crate::ssh::sftp::is_plain_name(&from) || !crate::ssh::sftp::is_plain_name(&to) {
        return Err(msg("nome inválido"));
    }
    let j = crate::ssh::sftp::join;
    Ok(sftp_of(&state, &sftp_id)?
        .rename(&j(&dir, &from), &j(&dir, &to))
        .await?)
}

/// Apaga um item de `dir`. `recursive` só para pasta com conteúdo (o frontend confirma antes).
#[tauri::command]
pub async fn sftp_remove(
    state: State<'_, AppState>,
    sftp_id: String,
    dir: String,
    name: String,
    recursive: bool,
) -> Result<(), CmdError> {
    if !crate::ssh::sftp::is_plain_name(&name) {
        return Err(msg("nome inválido"));
    }
    let path = crate::ssh::sftp::join(&dir, &name);
    Ok(sftp_of(&state, &sftp_id)?.remove(&path, recursive).await?)
}

/// Progresso de uma transferência (bytes feitos e total).
#[derive(Serialize, Clone)]
pub struct Progress {
    pub done: u64,
    pub total: u64,
}

fn begin_transfer(state: &AppState, id: &str) -> Arc<AtomicBool> {
    let flag = Arc::new(AtomicBool::new(false));
    state
        .transfers
        .lock()
        .unwrap()
        .insert(id.to_string(), flag.clone());
    flag
}

/// Baixa `dir/name` para `local_dir/name`. Sem `overwrite`, recusa um destino existente.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn sftp_download(
    state: State<'_, AppState>,
    sftp_id: String,
    transfer_id: String,
    dir: String,
    name: String,
    local_dir: String,
    overwrite: bool,
    on_progress: Channel<Progress>,
) -> Result<u64, CmdError> {
    if !crate::ssh::sftp::is_plain_name(&name) {
        return Err(msg("nome inválido"));
    }
    let sftp = sftp_of(&state, &sftp_id)?;
    let flag = begin_transfer(&state, &transfer_id);
    let remote = crate::ssh::sftp::join(&dir, &name);
    let local = std::path::Path::new(&local_dir).join(&name);
    let r = sftp
        .download(&remote, &local, overwrite, &flag, &|done, total| {
            let _ = on_progress.send(Progress { done, total });
        })
        .await;
    state.transfers.lock().unwrap().remove(&transfer_id);
    Ok(r?)
}

/// Envia o arquivo local `local` para `dir/<nome do arquivo>`. Sem `overwrite`, recusa um destino existente.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn sftp_upload(
    state: State<'_, AppState>,
    sftp_id: String,
    transfer_id: String,
    local: String,
    dir: String,
    overwrite: bool,
    on_progress: Channel<Progress>,
) -> Result<u64, CmdError> {
    let path = std::path::Path::new(&local);
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| crate::ssh::sftp::is_plain_name(n))
        .ok_or_else(|| msg("arquivo inválido"))?
        .to_string();
    let sftp = sftp_of(&state, &sftp_id)?;
    let flag = begin_transfer(&state, &transfer_id);
    let remote = crate::ssh::sftp::join(&dir, &name);
    let r = sftp
        .upload(path, &remote, overwrite, &flag, &|done, total| {
            let _ = on_progress.send(Progress { done, total });
        })
        .await;
    state.transfers.lock().unwrap().remove(&transfer_id);
    Ok(r?)
}

#[tauri::command]
pub fn sftp_cancel(state: State<'_, AppState>, transfer_id: String) {
    if let Some(f) = state.transfers.lock().unwrap().get(&transfer_id) {
        f.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
pub async fn sftp_close(state: State<'_, AppState>, sftp_id: String) -> Result<(), CmdError> {
    let s = state.sftps.lock().unwrap().remove(&sftp_id);
    if let Some(s) = s {
        s.close().await;
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// Visão em dois painéis: cada lado é "local" (este computador) ou uma sessão SFTP aberta.
// ---------------------------------------------------------------------------------------------

fn endpoint(state: &AppState, ep: &str) -> Result<Endpoint, CmdError> {
    if ep == "local" {
        Ok(Endpoint::Local)
    } else if let Some(distro) = ep.strip_prefix("wsl:") {
        // Uma distribuição do WSL deste computador (não é uma sessão SFTP).
        Ok(Endpoint::Wsl(crate::wsl::Wsl::for_distro(distro)?))
    } else {
        Ok(Endpoint::Remote(sftp_of(state, ep)?))
    }
}

fn plain(name: &str) -> Result<(), CmdError> {
    if crate::ssh::sftp::is_plain_name(name) {
        Ok(())
    } else {
        Err(msg("nome inválido"))
    }
}

#[tauri::command]
pub async fn fs_home(state: State<'_, AppState>, ep: String) -> Result<String, CmdError> {
    Ok(endpoint(&state, &ep)?.home().await?)
}

#[tauri::command]
pub async fn fs_resolve(
    state: State<'_, AppState>,
    ep: String,
    path: String,
) -> Result<String, CmdError> {
    Ok(endpoint(&state, &ep)?.resolve(&path).await?)
}

#[tauri::command]
pub async fn fs_list(
    state: State<'_, AppState>,
    ep: String,
    path: String,
) -> Result<Vec<Entry>, CmdError> {
    Ok(endpoint(&state, &ep)?.list(&path).await?)
}

#[tauri::command]
pub async fn fs_mkdir(
    state: State<'_, AppState>,
    ep: String,
    dir: String,
    name: String,
) -> Result<(), CmdError> {
    plain(&name)?;
    let e = endpoint(&state, &ep)?;
    Ok(e.mkdir(&e.join(&dir, &name)).await?)
}

#[tauri::command]
pub async fn fs_rename(
    state: State<'_, AppState>,
    ep: String,
    dir: String,
    from: String,
    to: String,
) -> Result<(), CmdError> {
    plain(&from)?;
    plain(&to)?;
    let e = endpoint(&state, &ep)?;
    Ok(e.rename(&e.join(&dir, &from), &e.join(&dir, &to)).await?)
}

// ---------------------------------------------------------------------------------------------
// Temas externos da interface (arquivos de dados na pasta `themes/`).
// ---------------------------------------------------------------------------------------------

/// Os temas da pasta (e os arquivos que não serviram, com o motivo).
#[tauri::command]
pub fn themes_list() -> crate::themes::ThemeListing {
    let dir = crate::themes::dir();
    let _ = std::fs::create_dir_all(&dir);
    crate::themes::list_dir(&dir)
}

#[derive(Serialize)]
pub struct ThemeImport {
    imported: Vec<crate::themes::ThemeEntry>,
    warnings: Vec<String>,
}

/// Importa um arquivo de tema (formato próprio, Windows Terminal, Base16 ou iTerm2): valida, converte para o
/// formato próprio e grava na pasta de temas. Só lê o arquivo escolhido; nada é executado.
#[tauri::command]
pub fn themes_import(path: String) -> Result<ThemeImport, CmdError> {
    use crate::themes;
    let p = std::path::Path::new(&path);
    let meta = std::fs::metadata(p).map_err(msg)?;
    if !meta.is_file() {
        return Err(msg("Escolha um arquivo"));
    }
    if meta.len() > themes::MAX_BYTES {
        return Err(msg(themes::ThemeError::TooBig));
    }
    let bytes = std::fs::read(p).map_err(msg)?;
    let file_name = p
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let parsed = themes::parse_any(&bytes, &file_name).map_err(msg)?;
    let dir = themes::dir();
    std::fs::create_dir_all(&dir).map_err(msg)?;
    let mut warnings = Vec::new();
    let mut written = Vec::new();
    for t in &parsed {
        let name = themes::stored_file_name(t);
        let target = dir.join(&name);
        if target.exists() {
            warnings.push(format!("«{}» já existia e foi atualizado", t.name));
        }
        let text = serde_json::to_vec_pretty(&themes::to_native_json(t)).map_err(msg)?;
        std::fs::write(&target, text).map_err(msg)?;
        if t.terminal.is_none() {
            warnings.push(format!(
                "«{}» não traz cores de terminal: só a interface foi importada",
                t.name
            ));
        }
        written.push(name);
    }
    let imported = themes::list_dir(&dir)
        .themes
        .into_iter()
        .filter(|e| written.contains(&e.file))
        .collect();
    Ok(ThemeImport { imported, warnings })
}

/// Remove o arquivo de um tema externo (`ext:<nome>`). Arquivo com vários temas só se apaga na própria pasta.
#[tauri::command]
pub fn themes_remove(id: String) -> Result<(), CmdError> {
    let dir = crate::themes::dir();
    let listing = crate::themes::list_dir(&dir);
    let entry = listing
        .themes
        .iter()
        .find(|e| e.id == id)
        .ok_or_else(|| msg("esse tema não está mais na pasta"))?;
    if listing
        .themes
        .iter()
        .filter(|e| e.file == entry.file)
        .count()
        > 1
    {
        return Err(msg(format!(
            "o arquivo {} tem vários temas: apague-o direto na pasta de temas",
            entry.file
        )));
    }
    std::fs::remove_file(dir.join(&entry.file)).map_err(msg)
}

/// Abre a pasta de temas no gerenciador de arquivos do sistema.
#[tauri::command]
pub fn themes_open_folder() -> Result<(), CmdError> {
    let dir = crate::themes::dir();
    std::fs::create_dir_all(&dir).map_err(msg)?;
    #[cfg(target_os = "windows")]
    let opener = "explorer";
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let opener = "xdg-open";
    std::process::Command::new(opener)
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| msg(format!("não consegui abrir a pasta: {e}")))
}

/// Abre o arquivo no programa padrão do sistema (nunca executáveis: `edit::prepare` já os recusa).
fn open_with_system(path: &std::path::Path) -> Result<(), CmdError> {
    #[cfg(target_os = "windows")]
    let opener = "explorer";
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let opener = "xdg-open";
    std::process::Command::new(opener)
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| {
            msg(format!(
                "não consegui abrir o arquivo no editor do sistema: {e}"
            ))
        })
}

#[derive(Serialize)]
pub struct EditInfo {
    edit_id: String,
    name: String,
    local_path: String,
}

/// «Editar»: baixa o arquivo para uma pasta temporária e o abre no editor do sistema. Nada volta ao
/// servidor sem o usuário pedir (`sftp_edit_save`).
#[tauri::command]
pub async fn sftp_edit_open(
    state: State<'_, AppState>,
    sftp_id: String,
    dir: String,
    name: String,
) -> Result<EditInfo, CmdError> {
    let sftp = sftp_of(&state, &sftp_id)?;
    let session = crate::edit::prepare(&sftp, &sftp_id, &dir, &name).await?;
    if let Err(e) = open_with_system(&session.local_path) {
        crate::edit::discard(&session);
        return Err(e);
    }
    let edit_id = uuid::Uuid::new_v4().to_string();
    let info = EditInfo {
        edit_id: edit_id.clone(),
        name: session.name.clone(),
        local_path: session.local_path.to_string_lossy().into_owned(),
    };
    state.edits.lock().unwrap().insert(edit_id, session);
    Ok(info)
}

#[derive(Serialize)]
pub struct EditStatus {
    /// O arquivo local foi alterado depois do último download/envio.
    changed: bool,
}

#[tauri::command]
pub fn sftp_edit_status(
    state: State<'_, AppState>,
    edit_id: String,
) -> Result<EditStatus, CmdError> {
    let edits = state.edits.lock().unwrap();
    let s = edits.get(&edit_id).ok_or_else(|| msg("edição encerrada"))?;
    Ok(EditStatus {
        changed: crate::edit::local_changed(s),
    })
}

/// Envia as alterações de volta ao servidor (ação explícita). Sem `force`, recusa se o servidor mudou o arquivo.
#[tauri::command]
pub async fn sftp_edit_save(
    state: State<'_, AppState>,
    edit_id: String,
    force: bool,
) -> Result<(), CmdError> {
    // Tira a edição do mapa durante o envio (sem segurar o lock) e a devolve no fim.
    let mut s = state
        .edits
        .lock()
        .unwrap()
        .remove(&edit_id)
        .ok_or_else(|| msg("edição encerrada"))?;
    let result = match sftp_of(&state, &s.sftp_id) {
        Ok(sftp) => crate::edit::save(&sftp, &mut s, force)
            .await
            .map_err(CmdError::from),
        Err(e) => Err(e),
    };
    state.edits.lock().unwrap().insert(edit_id, s);
    result
}

/// Fecha a edição e apaga a cópia temporária.
#[tauri::command]
pub fn sftp_edit_close(state: State<'_, AppState>, edit_id: String) {
    if let Some(s) = state.edits.lock().unwrap().remove(&edit_id) {
        crate::edit::discard(&s);
    }
}

/// Move `src_dir/name` para `dst_dir' na mesma origem (F6 entre painéis da mesma conexão ou do mesmo disco).
#[tauri::command]
pub async fn fs_move(
    state: State<'_, AppState>,
    ep: String,
    src_dir: String,
    name: String,
    dst_dir: String,
    overwrite: bool,
) -> Result<(), CmdError> {
    plain(&name)?;
    let e = endpoint(&state, &ep)?;
    if src_dir == dst_dir {
        return Err(msg("origem e destino são a mesma pasta"));
    }
    Ok(e.move_item(
        &e.join(&src_dir, &name),
        &e.join(&dst_dir, &name),
        overwrite,
    )
    .await?)
}

/// Troca as permissões de `dir/name`. Ação explícita do usuário (diálogo «Permissões»).
#[tauri::command]
pub async fn fs_chmod(
    state: State<'_, AppState>,
    ep: String,
    dir: String,
    name: String,
    mode: u32,
    recursive: bool,
) -> Result<(), CmdError> {
    plain(&name)?;
    if mode > 0o7777 {
        return Err(msg("Permissões inválidas"));
    }
    let e = endpoint(&state, &ep)?;
    Ok(e.chmod(&e.join(&dir, &name), mode, recursive).await?)
}

#[tauri::command]
pub async fn fs_remove(
    state: State<'_, AppState>,
    ep: String,
    dir: String,
    name: String,
    recursive: bool,
) -> Result<(), CmdError> {
    plain(&name)?;
    let e = endpoint(&state, &ep)?;
    Ok(e.remove(&e.join(&dir, &name), recursive).await?)
}

/// Copia `src_dir/name` (arquivo ou pasta) de `src_ep` para dentro de `dst_dir` em `dst_ep`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn fs_copy(
    state: State<'_, AppState>,
    src_ep: String,
    src_dir: String,
    name: String,
    dst_ep: String,
    dst_dir: String,
    existing: Existing,
    transfer_id: String,
    on_progress: Channel<CopyProgress>,
) -> Result<CopySummary, CmdError> {
    plain(&name)?;
    let src = endpoint(&state, &src_ep)?;
    let dst = endpoint(&state, &dst_ep)?;
    let flag = begin_transfer(&state, &transfer_id);
    let r = files::copy_item(
        &src,
        &src.join(&src_dir, &name),
        &dst,
        &dst_dir,
        existing,
        &flag,
        &|p| {
            let _ = on_progress.send(p);
        },
    )
    .await;
    state.transfers.lock().unwrap().remove(&transfer_id);
    Ok(r?)
}

// ---------------------------------------------------------------------------------------------
// Logs das sessões
// ---------------------------------------------------------------------------------------------

/// Pasta raiz dos logs: a escolhida nas preferências ou a padrão (dentro dos dados do app).
fn logs_root(settings: &store::Settings) -> std::path::PathBuf {
    let custom = settings.log_dir.trim();
    if custom.is_empty() {
        store::data_dir().join("logs")
    } else {
        std::path::PathBuf::from(custom)
    }
}

fn close_reason_text(r: &CloseReason) -> String {
    match r {
        CloseReason::Exited(code) => format!("o shell terminou, código {code}"),
        CloseReason::Dropped(m) => format!("conexão perdida: {m}"),
        CloseReason::Local => "encerrada por você".into(),
    }
}

/// Abre o log da sessão se estiver ligado (a escolha da conexão vence a preferência global). Falha de
/// disco nunca impede a sessão: ela só fica sem log.
/// Log do terminal local (só a preferência global) ou de uma conexão WSL (as opções dela vencem a global).
async fn start_local_log(
    spec: &crate::local_pty::LocalSpec,
    conn: Option<&crate::model::Connection>,
) -> Option<SessionLog> {
    let settings = store::load_settings();
    if !conn
        .and_then(|c| c.session_log)
        .unwrap_or(settings.session_log)
    {
        return None;
    }
    let format = LogFormat::parse(
        conn.and_then(|c| c.log_format.as_deref())
            .unwrap_or(&settings.log_format),
    );
    let name = conn.map_or("Terminal local", |c| c.name.as_str());
    let dir = session_log::connection_dir(&logs_root(&settings), name);
    if conn.is_some_and(|c| c.log_cleanup) {
        session_log::cleanup_connection(&dir);
    }
    SessionLog::start(LogSpec {
        dir,
        format,
        header: format!("# SSH Remote — {name} ({})", spec.label),
        max_file_bytes: session_log::MAX_FILE_BYTES,
    })
    .await
    .ok()
}

async fn start_session_log(conn_id: &str, target: &Target) -> Option<SessionLog> {
    let conns = store::load_connections();
    let settings = store::load_settings();
    let (c, _) = resolve::find_with_path(&conns.roots, conn_id)?;
    if !c.session_log.unwrap_or(settings.session_log) {
        return None;
    }
    let format = LogFormat::parse(c.log_format.as_deref().unwrap_or(&settings.log_format));
    let dir = session_log::connection_dir(&logs_root(&settings), &c.name);
    if c.log_cleanup {
        session_log::cleanup_connection(&dir);
    }
    let header = format!(
        "# SSH Remote — {} ({}@{}:{})",
        c.name, target.user, target.host, target.port
    );
    SessionLog::start(LogSpec {
        dir,
        format,
        header,
        max_file_bytes: session_log::MAX_FILE_BYTES,
    })
    .await
    .ok()
}

/// Ao abrir o app: limpa os logs antigos das conexões em que o usuário ligou a limpeza.
pub fn cleanup_logs_at_startup() {
    let conns = store::load_connections();
    let settings = store::load_settings();
    let root = logs_root(&settings);
    fn walk(nodes: &[Node], root: &std::path::Path) {
        for n in nodes {
            match n {
                Node::Connection(c) if c.log_cleanup => {
                    session_log::cleanup_connection(&session_log::connection_dir(root, &c.name));
                }
                Node::Folder(f) => walk(&f.children, root),
                _ => {}
            }
        }
    }
    walk(&conns.roots, &root);
}

#[derive(Serialize)]
pub struct LogsInfo {
    dir: String,
    files: usize,
    bytes: u64,
}

/// Onde ficam os logs e quanto ocupam.
#[tauri::command]
pub fn logs_info() -> LogsInfo {
    let root = logs_root(&store::load_settings());
    let (files, bytes) = session_log::stats(&root);
    LogsInfo {
        dir: root.to_string_lossy().into_owned(),
        files,
        bytes,
    }
}

fn log_dir_of(conn_id: Option<&str>) -> std::path::PathBuf {
    let root = logs_root(&store::load_settings());
    match conn_id {
        Some(LOCAL_SHELL_ID) => session_log::connection_dir(&root, "Terminal local"),
        Some(id) => {
            let conns = store::load_connections();
            match resolve::find_with_path(&conns.roots, id) {
                Some((c, _)) => session_log::connection_dir(&root, &c.name),
                None => root,
            }
        }
        None => root,
    }
}

/// Abre a pasta dos logs (de uma conexão ou de todas) no gerenciador de arquivos do sistema.
#[tauri::command]
pub fn logs_open_folder(conn_id: Option<String>) -> Result<(), CmdError> {
    let mut dir = log_dir_of(conn_id.as_deref());
    if !dir.exists() {
        dir = logs_root(&store::load_settings());
    }
    std::fs::create_dir_all(&dir).map_err(msg)?;
    #[cfg(target_os = "windows")]
    let opener = "explorer";
    #[cfg(target_os = "macos")]
    let opener = "open";
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let opener = "xdg-open";
    std::process::Command::new(opener)
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| msg(format!("não consegui abrir a pasta: {e}")))
}

#[derive(Serialize)]
pub struct LogsDeleted {
    files: usize,
    bytes: u64,
}

/// Apaga os logs de uma conexão (ou de todas). Arquivos de sessões abertas agora ficam.
#[tauri::command]
pub fn logs_delete(conn_id: Option<String>) -> LogsDeleted {
    let r = match conn_id.as_deref() {
        Some(_) => session_log::delete_connection_logs(&log_dir_of(conn_id.as_deref())),
        None => session_log::delete_all_logs(&logs_root(&store::load_settings())),
    };
    LogsDeleted {
        files: r.files,
        bytes: r.bytes,
    }
}

// ---------------------------------------------------------------------------------------------
// Sincronização por pasta compartilhada (conexões e senhas, cifradas pela senha de sincronização).
// ---------------------------------------------------------------------------------------------

#[derive(Serialize)]
pub struct SyncStatus {
    pub configured: bool,
    pub dir: String,
    pub last_sync: Option<String>,
    /// A pasta escolhida ainda existe?
    pub dir_ok: bool,
}

#[tauri::command]
pub fn sync_status() -> SyncStatus {
    let c = store::load_sync_config();
    SyncStatus {
        configured: !c.dir.is_empty(),
        dir_ok: !c.dir.is_empty() && std::path::Path::new(&c.dir).is_dir(),
        dir: c.dir,
        last_sync: c.last_sync,
    }
}

fn sync_file(dir: &str) -> std::path::PathBuf {
    std::path::Path::new(dir).join(crate::sync::FILE_NAME)
}

/// Liga a sincronização: guarda a pasta e a senha (no cofre). Se a pasta já tem o arquivo de outra
/// máquina, confere a senha antes de aceitar.
#[tauri::command]
pub fn sync_setup(
    state: State<'_, AppState>,
    dir: String,
    password: String,
) -> Result<SyncStatus, CmdError> {
    let dir = dir.trim().to_string();
    if password.is_empty() {
        return Err(msg("Informe a senha de sincronização"));
    }
    if !std::path::Path::new(&dir).is_dir() {
        return Err(msg("A pasta escolhida não existe"));
    }
    let mut guard = state.vault.lock().unwrap();
    let vault = guard.as_mut().ok_or(CmdError::VaultLocked)?;
    if let Ok(bytes) = std::fs::read(sync_file(&dir)) {
        crate::sync::open(&password, &bytes).map_err(msg)?;
    }
    vault
        .set_many(HashMap::from([(
            crate::sync::VAULT_KEY.to_string(),
            password,
        )]))
        .map_err(msg)?;
    // Outra pasta ou outra senha: a base antiga não vale mais.
    let _ = std::fs::remove_file(store::sync_base_path());
    store::save_sync_config(&store::SyncConfig {
        dir,
        last_sync: None,
    })
    .map_err(msg)?;
    drop(guard);
    Ok(sync_status())
}

/// Desliga a sincronização neste computador (o arquivo na pasta e os dados daqui ficam como estão).
#[tauri::command]
pub fn sync_disable(state: State<'_, AppState>) -> Result<(), CmdError> {
    if let Some(v) = state.vault.lock().unwrap().as_mut() {
        v.remove(crate::sync::VAULT_KEY).map_err(msg)?;
    }
    let _ = std::fs::remove_file(store::sync_base_path());
    store::save_sync_config(&store::SyncConfig::default()).map_err(msg)
}

#[derive(Serialize)]
pub struct SyncReport {
    pub summary: crate::sync::SyncSummary,
    pub last_sync: String,
}

/// Sincroniza agora: mescla, grava as senhas no cofre, a árvore daqui e o arquivo da pasta.
#[tauri::command]
pub fn sync_now(state: State<'_, AppState>) -> Result<SyncReport, CmdError> {
    let cfg = store::load_sync_config();
    if cfg.dir.is_empty() {
        return Err(msg("A sincronização não está ligada"));
    }
    if !std::path::Path::new(&cfg.dir).is_dir() {
        return Err(msg(format!(
            "A pasta de sincronização não está disponível: {}",
            cfg.dir
        )));
    }
    let mut guard = state.vault.lock().unwrap();
    let vault = guard.as_mut().ok_or(CmdError::VaultLocked)?;
    let password = vault
        .get(crate::sync::VAULT_KEY)
        .map(str::to_string)
        .ok_or_else(|| {
            msg("A senha de sincronização não está no cofre: ligue a sincronização de novo")
        })?;
    let local = store::load_connections();
    let version = local.version.max(1);
    let (_, summary) = crate::sync::run(
        std::path::Path::new(&cfg.dir),
        &store::sync_base_path(),
        &password,
        &local.roots,
        vault,
        &|roots| {
            store::save_connections(&store::Connections {
                version,
                roots: roots.to_vec(),
            })
        },
    )
    .map_err(msg)?;
    let last_sync = chrono::Local::now().format("%d/%m/%Y %H:%M").to_string();
    store::save_sync_config(&store::SyncConfig {
        dir: cfg.dir,
        last_sync: Some(last_sync.clone()),
    })
    .map_err(msg)?;
    Ok(SyncReport { summary, last_sync })
}
