import { Channel, invoke } from "@tauri-apps/api/core";
import type { CmdError, Effective, Forward, ForwardStatus, FolderView, ImportPreview, MergeMode, Node, PromptRequest, Settings, Snippet, SyncReport, SyncStatus } from "../types";
import type { CloseInfo, SessionApi } from "./session";
import type { LocalShellInfo } from "./local-shell";
import type { WslInfo } from "./wsl";
import type { SftpEntry } from "./sftp";
import type { ThemeImportResult, ThemeListing } from "./external-themes";

export interface VaultStatus {
  exists: boolean;
  unlocked: boolean;
  /** A senha mestra está guardada no cofre do sistema (abre sozinho na próxima vez). */
  remembered: boolean;
}

export interface CopyProgress { done: number; total: number; files_done: number; files_total: number; current: string }
export interface CopySummary { files: number; bytes: number; skipped: number }

export type AskPromptFn = (request: PromptRequest) => Promise<string[] | null>;

/** Canal das perguntas do servidor: cada mensagem vira uma pergunta ao usuário e a resposta volta por `session_answer`. */
function promptChannel(ask: AskPromptFn): Channel<PromptRequest> {
  const ch = new Channel<PromptRequest>();
  ch.onmessage = (req) => {
    void ask(req)
      .catch(() => null)
      .then((answers) => invoke<void>("session_answer", { promptId: req.id, answers }));
  };
  return ch;
}

export const api = {
  vaultStatus: () => invoke<VaultStatus>("vault_status"),
  /** `remember`: guarda a senha mestra no cofre do sistema. `remember_error` vem preenchido se o sistema recusou. */
  vaultUnlock: (password: string, remember = false) =>
    invoke<{ remember_error: string | null }>("vault_unlock", { password, remember }),
  /** Na abertura: abre o cofre com a senha lembrada no cofre do sistema, se houver. */
  vaultAutoUnlock: () => invoke<{ unlocked: boolean; notice: string | null }>("vault_auto_unlock"),
  /** Esquece a senha mestra guardada no cofre do sistema (o cofre de senhas não é tocado). */
  vaultForget: () => invoke<void>("vault_forget"),
  setSecret: (id: string, password: string | null) => invoke<void>("set_secret", { id, password }),
  /** Copia a senha do cofre de `from` para `to` (duplicar). false = não havia senha. */
  copySecret: (from: string, to: string) => invoke<boolean>("copy_secret", { from, to }),
  hasSecret: (id: string) => invoke<boolean>("has_secret", { id }),
  /** Histórico de comandos (assistente de comandos): escopo -> comandos. Só neste computador. */
  loadHistory: () => invoke<unknown>("load_history"),
  saveHistory: (history: unknown) => invoke<void>("save_history", { history }),
  clearHistory: () => invoke<void>("clear_history"),
  listSnippets: () => invoke<Snippet[]>("list_snippets"),
  saveSnippets: (snippets: Snippet[]) => invoke<void>("save_snippets", { snippets }),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  listConnections: () => invoke<Node[]>("list_connections"),
  saveConnections: (roots: Node[]) => invoke<void>("save_connections", { roots }),
  importPreview: (path: string, masterPassword: string | undefined, mode: MergeMode) =>
    invoke<ImportPreview>("import_preview", { path, masterPassword, mode }),
  importMremoteng: (path: string, masterPassword: string | undefined, mode: MergeMode) =>
    invoke<ImportPreview>("import_mremoteng", { path, masterPassword, mode }),
  /** Exporta as conexões (todas, ou só `nodeId` com o que há dentro) para um arquivo JSON, sem senhas. */
  exportConnections: (path: string, nodeId: string | null) =>
    invoke<{ connections: number; folders: number }>("export_connections", { path, nodeId }),
  importNativePreview: (path: string, mode: MergeMode) => invoke<ImportPreview>("import_native_preview", { path, mode }),
  importNative: (path: string, mode: MergeMode) => invoke<ImportPreview>("import_native", { path, mode }),
  /** Caminho do ~/.ssh/config, se existir. */
  defaultSshConfigPath: () => invoke<string | null>("default_ssh_config_path"),
  importSshconfigPreview: (path: string, mode: MergeMode) => invoke<ImportPreview>("import_sshconfig_preview", { path, mode }),
  importSshconfig: (path: string, mode: MergeMode) => invoke<ImportPreview>("import_sshconfig", { path, mode }),
  resolveConnections: () => invoke<Record<string, Effective>>("resolve_connections"),
  folderView: (parent: string | null) => invoke<FolderView | null>("folder_view", { parent }),
  trustHost: (host: string, port: number, fingerprint: string) =>
    invoke<void>("trust_host", { host, port, fingerprint }),
  /** Somente autentica e desconecta; nunca executa comandos no host. */
  testConnection: (id: string, passphrase: string | undefined, askPrompt: AskPromptFn) =>
    invoke<void>("test_connection", { id, passphrase, onPrompt: promptChannel(askPrompt) }),
  /** Resposta do usuário a uma pergunta do servidor (keyboard-interactive); `null` = cancelou. */
  sessionAnswer: (promptId: string, answers: string[] | null) => invoke<void>("session_answer", { promptId, answers }),
  saveWorkspace: (layout: unknown) => invoke<void>("save_workspace", { layout }),
  loadWorkspace: () => invoke<unknown | null>("load_workspace"),
  sessionWrite: (sessionId: string, data: number[]) => invoke<void>("session_write", { sessionId, data }),
  sessionResize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("session_resize", { sessionId, cols, rows }),
  sessionClose: (sessionId: string) => invoke<void>("session_close", { sessionId }),
  sessionTunnelOpen: (sessionId: string, forward: Forward) => invoke<void>("session_tunnel_open", { sessionId, forward }),
  sessionTunnelClose: (sessionId: string, index: number) => invoke<void>("session_tunnel_close", { sessionId, index }),
  sessionTunnelReopen: (sessionId: string, index: number) => invoke<void>("session_tunnel_reopen", { sessionId, index }),
  /** SFTP (painel de arquivos): tudo por ação do usuário. Devolve a pasta inicial. */
  sftpOpen: (id: string, sftpId: string, passphrase: string | undefined, askPrompt: AskPromptFn) =>
    invoke<string>("sftp_open", { id, sftpId, passphrase, onPrompt: promptChannel(askPrompt) }),
  sftpList: (sftpId: string, path: string) => invoke<SftpEntry[]>("sftp_list", { sftpId, path }),
  sftpResolve: (sftpId: string, path: string) => invoke<string>("sftp_resolve", { sftpId, path }),
  sftpMkdir: (sftpId: string, dir: string, name: string) => invoke<void>("sftp_mkdir", { sftpId, dir, name }),
  sftpRename: (sftpId: string, dir: string, from: string, to: string) => invoke<void>("sftp_rename", { sftpId, dir, from, to }),
  sftpRemove: (sftpId: string, dir: string, name: string, recursive: boolean) => invoke<void>("sftp_remove", { sftpId, dir, name, recursive }),
  sftpDownload: (sftpId: string, transferId: string, dir: string, name: string, localDir: string, overwrite: boolean, onProgress: (done: number, total: number) => void) => {
    const ch = new Channel<{ done: number; total: number }>();
    ch.onmessage = (p) => onProgress(p.done, p.total);
    return invoke<number>("sftp_download", { sftpId, transferId, dir, name, localDir, overwrite, onProgress: ch });
  },
  sftpUpload: (sftpId: string, transferId: string, local: string, dir: string, overwrite: boolean, onProgress: (done: number, total: number) => void) => {
    const ch = new Channel<{ done: number; total: number }>();
    ch.onmessage = (p) => onProgress(p.done, p.total);
    return invoke<number>("sftp_upload", { sftpId, transferId, local, dir, overwrite, onProgress: ch });
  },
  sftpCancel: (transferId: string) => invoke<void>("sftp_cancel", { transferId }),
  sftpClose: (sftpId: string) => invoke<void>("sftp_close", { sftpId }),
  /** Dois painéis: `ep` é "local" (este computador) ou o id de uma sessão SFTP aberta. */
  fsHome: (ep: string) => invoke<string>("fs_home", { ep }),
  fsResolve: (ep: string, path: string) => invoke<string>("fs_resolve", { ep, path }),
  fsList: (ep: string, path: string) => invoke<SftpEntry[]>("fs_list", { ep, path }),
  fsMkdir: (ep: string, dir: string, name: string) => invoke<void>("fs_mkdir", { ep, dir, name }),
  /** Editar um arquivo remoto: baixa para uma pasta temporária e abre no editor do sistema; enviar de volta só a pedido. */
  sftpEditOpen: (sftpId: string, dir: string, name: string) => invoke<{ edit_id: string; name: string; local_path: string }>("sftp_edit_open", { sftpId, dir, name }),
  sftpEditStatus: (editId: string) => invoke<{ changed: boolean }>("sftp_edit_status", { editId }),
  sftpEditSave: (editId: string, force: boolean) => invoke<void>("sftp_edit_save", { editId, force }),
  sftpEditClose: (editId: string) => invoke<void>("sftp_edit_close", { editId }),
  /** Move `srcDir/name` para `dstDir` na mesma origem (renomear de pasta). */
  fsMove: (ep: string, srcDir: string, name: string, dstDir: string, overwrite: boolean) => invoke<void>("fs_move", { ep, srcDir, name, dstDir, overwrite }),
  fsChmod: (ep: string, dir: string, name: string, mode: number, recursive: boolean) => invoke<void>("fs_chmod", { ep, dir, name, mode, recursive }),
  fsRename: (ep: string, dir: string, from: string, to: string) => invoke<void>("fs_rename", { ep, dir, from, to }),
  fsRemove: (ep: string, dir: string, name: string, recursive: boolean) => invoke<void>("fs_remove", { ep, dir, name, recursive }),
  /** Copia `srcDir/name` (arquivo ou pasta) para dentro de `dstDir`, entre quaisquer duas origens. */
  fsCopy: (
    srcEp: string, srcDir: string, name: string, dstEp: string, dstDir: string, existing: "fail" | "overwrite" | "skip",
    transferId: string, onProgress: (p: CopyProgress) => void,
  ) => {
    const ch = new Channel<CopyProgress>();
    ch.onmessage = onProgress;
    return invoke<CopySummary>("fs_copy", { srcEp, srcDir, name, dstEp, dstDir, existing, transferId, onProgress: ch });
  },
  /** Sincronização por pasta compartilhada: estado, ligar (pasta + senha), desligar e sincronizar agora. */
  syncStatus: () => invoke<SyncStatus>("sync_status"),
  syncSetup: (dir: string, password: string) => invoke<SyncStatus>("sync_setup", { dir, password }),
  syncDisable: () => invoke<void>("sync_disable"),
  syncNow: () => invoke<SyncReport>("sync_now"),
  /** Fecha de verdade uma janela separada (o `window.close()` da página não basta em todos os sistemas). */
  /** Lê um arquivo .sh para o campo do script de inicialização (só devolve o texto; nada é executado). */
  readScriptFile: (path: string) => invoke<string>("read_script_file", { path }),
  /** Temas externos da interface: listar a pasta, importar um arquivo, remover e abrir a pasta. */
  themesList: () => invoke<ThemeListing>("themes_list"),
  themesImport: (path: string) => invoke<ThemeImportResult>("themes_import", { path }),
  themesRemove: (id: string) => invoke<void>("themes_remove", { id }),
  themesOpenFolder: () => invoke<void>("themes_open_folder"),
  saveTextFile: (path: string, text: string) => invoke<void>("save_text_file", { path, text }),
  loadTextFile: (path: string) => invoke<string>("load_text_file", { path }),
  closePopout: (id: string) => invoke<void>("close_popout", { id }),
  /** Logs das sessões: onde ficam e quanto ocupam; abrir a pasta; apagar (de uma conexão ou de todas). */
  logsInfo: () => invoke<{ dir: string; files: number; bytes: number }>("logs_info"),
  logsOpenFolder: (connId?: string) => invoke<void>("logs_open_folder", { connId: connId ?? null }),
  logsDelete: (connId?: string) => invoke<{ files: number; bytes: number }>("logs_delete", { connId: connId ?? null }),
  /** O shell que o «Terminal local» abre neste sistema (rótulo e sistema operacional). */
  localShellInfo: () => invoke<LocalShellInfo>("local_shell_info"),
  /** Distribuições do WSL instaladas (só no Windows; nos outros sistemas vem «indisponível»). */
  wslDistros: () => invoke<WslInfo>("wsl_distros"),
  sessionOpen: (
    id: string, sessionId: string, cols: number, rows: number, passphrase: string | undefined,
    onOutput: (b: Uint8Array) => void, onClose: (info: CloseInfo) => void, askPrompt: AskPromptFn,
    onForwards: (status: ForwardStatus[]) => void = () => undefined,
  ) => {
    const out = new Channel<ArrayBuffer>();
    out.onmessage = (m) => onOutput(new Uint8Array(m));
    const close = new Channel<CloseInfo>();
    close.onmessage = onClose;
    const fwd = new Channel<ForwardStatus[]>();
    fwd.onmessage = onForwards;
    return invoke<string | null>("session_open", { id, sessionId, cols, rows, passphrase, onOutput: out, onClose: close, onPrompt: promptChannel(askPrompt), onForward: fwd });
  },
};

export const asCmdError = (e: unknown): CmdError =>
  typeof e === "object" && e !== null && "kind" in e ? (e as CmdError) : { kind: "message", message: String(e) };

/** Adaptador do backend Tauri para o `SessionController`. */
export const sessionApi: SessionApi = {
  open: (connId, sessionId, cols, rows, passphrase, onOutput, onClose, askPrompt, onForwards) =>
    api.sessionOpen(connId, sessionId, cols, rows, passphrase, onOutput, onClose, askPrompt, onForwards),
  write: (sessionId, data) => void api.sessionWrite(sessionId, Array.from(data)),
  resize: (sessionId, cols, rows) => void api.sessionResize(sessionId, cols, rows),
  close: (sessionId) => api.sessionClose(sessionId),
  tunnelOpen: (sessionId, forward) => api.sessionTunnelOpen(sessionId, forward),
  tunnelClose: (sessionId, index) => api.sessionTunnelClose(sessionId, index),
  tunnelReopen: (sessionId, index) => api.sessionTunnelReopen(sessionId, index),
  trustHost: (host, port, fp) => api.trustHost(host, port, fp),
};
