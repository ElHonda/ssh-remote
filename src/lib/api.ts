import { Channel, invoke } from "@tauri-apps/api/core";
import type { CmdError, Effective, FolderView, ImportPreview, MergeMode, Node, Settings } from "../types";
import type { CloseInfo, SessionApi } from "./session";

export const api = {
  vaultStatus: () => invoke<{ exists: boolean; unlocked: boolean }>("vault_status"),
  vaultUnlock: (password: string) => invoke<void>("vault_unlock", { password }),
  setSecret: (id: string, password: string | null) => invoke<void>("set_secret", { id, password }),
  /** Copia a senha do cofre de `from` para `to` (duplicar). false = não havia senha. */
  copySecret: (from: string, to: string) => invoke<boolean>("copy_secret", { from, to }),
  hasSecret: (id: string) => invoke<boolean>("has_secret", { id }),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  listConnections: () => invoke<Node[]>("list_connections"),
  saveConnections: (roots: Node[]) => invoke<void>("save_connections", { roots }),
  importPreview: (path: string, masterPassword: string | undefined, mode: MergeMode) =>
    invoke<ImportPreview>("import_preview", { path, masterPassword, mode }),
  importMremoteng: (path: string, masterPassword: string | undefined, mode: MergeMode) =>
    invoke<ImportPreview>("import_mremoteng", { path, masterPassword, mode }),
  resolveConnections: () => invoke<Record<string, Effective>>("resolve_connections"),
  folderView: (parent: string | null) => invoke<FolderView | null>("folder_view", { parent }),
  trustHost: (host: string, port: number, fingerprint: string) =>
    invoke<void>("trust_host", { host, port, fingerprint }),
  /** Somente autentica e desconecta; nunca executa comandos no host. */
  testConnection: (id: string, passphrase?: string) => invoke<void>("test_connection", { id, passphrase }),
  saveWorkspace: (layout: unknown) => invoke<void>("save_workspace", { layout }),
  loadWorkspace: () => invoke<unknown | null>("load_workspace"),
  sessionWrite: (sessionId: string, data: number[]) => invoke<void>("session_write", { sessionId, data }),
  sessionResize: (sessionId: string, cols: number, rows: number) =>
    invoke<void>("session_resize", { sessionId, cols, rows }),
  sessionClose: (sessionId: string) => invoke<void>("session_close", { sessionId }),
  sessionOpen: (
    id: string, sessionId: string, cols: number, rows: number, passphrase: string | undefined,
    onOutput: (b: Uint8Array) => void, onClose: (info: CloseInfo) => void,
  ) => {
    const out = new Channel<ArrayBuffer>();
    out.onmessage = (m) => onOutput(new Uint8Array(m));
    const close = new Channel<CloseInfo>();
    close.onmessage = onClose;
    return invoke<void>("session_open", { id, sessionId, cols, rows, passphrase, onOutput: out, onClose: close });
  },
};

export const asCmdError = (e: unknown): CmdError =>
  typeof e === "object" && e !== null && "kind" in e ? (e as CmdError) : { kind: "message", message: String(e) };

/** Adaptador do backend Tauri para o `SessionController`. */
export const sessionApi: SessionApi = {
  open: (connId, sessionId, cols, rows, passphrase, onOutput, onClose) =>
    api.sessionOpen(connId, sessionId, cols, rows, passphrase, onOutput, onClose),
  write: (sessionId, data) => void api.sessionWrite(sessionId, Array.from(data)),
  resize: (sessionId, cols, rows) => void api.sessionResize(sessionId, cols, rows),
  close: (sessionId) => api.sessionClose(sessionId),
  trustHost: (host, port, fp) => api.trustHost(host, port, fp),
};
