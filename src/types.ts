export type AuthMethod = "password" | "key" | "agent" | "interactive";

export interface AuthDefaults {
  method: AuthMethod;
  key_path?: string | null;
  secret_ref?: string | null;
}

/** O que uma pasta define para as conexões abaixo (null/ausente = não define). */
export interface FolderDefaults {
  user?: string | null;
  port?: number | null;
  auth?: AuthDefaults | null;
  jump_host?: string | null;
  auto_reconnect?: boolean | null;
  /** Script de inicialização que as conexões da pasta herdam. */
  startup_script?: string | null;
  /** Esquema de cores do terminal (id embutido ou `ext:<nome>`); ausente = o das Preferências (em pasta: a pasta não define). */
  terminal_scheme?: string | null;
  /** Começo e fim do host que as conexões da pasta completam (ex.: «10.51.10.» + «21»). */
  host_prefix?: string | null;
  host_suffix?: string | null;
}

/** Por campo: a conexão usa o valor da pasta mais próxima que o define. */
export interface Inherit {
  user: boolean;
  port: boolean;
  auth: boolean;
  jump_host: boolean;
  auto_reconnect: boolean;
  startup_script: boolean;
  terminal_scheme: boolean;
  /** O host da conexão é só a parte do meio: prefixo e sufixo vêm da pasta. */
  host: boolean;
}

export const NO_INHERIT: Inherit = { user: false, port: false, auth: false, jump_host: false, auto_reconnect: false, startup_script: false, terminal_scheme: false, host: false };

export interface Folder {
  kind: "folder";
  id: string;
  name: string;
  children: Node[];
  defaults?: FolderDefaults;
  /** Cor de destaque (id da paleta). As conexões de dentro sem cor própria a herdam, só na aparência. */
  color?: string | null;
}

export interface Connection {
  kind: "connection";
  id: string;
  name: string;
  host: string;
  port: number;
  user: string;
  /** `wsl`: uma distribuição do WSL deste computador (Windows); o campo `host` guarda o nome da distro. */
  protocol: "ssh2" | "ssh1" | "wsl";
  description: string;
  panel: string;
  secret_ref?: string | null;
  key_path?: string | null;
  use_agent: boolean;
  /** Autenticação interativa (keyboard-interactive): o servidor pergunta, o usuário responde. */
  interactive?: boolean;
  jump_host?: string | null;
  auto_reconnect?: boolean;
  inherit?: Inherit;
  /** Cor de destaque na árvore e nas abas (id da paleta). */
  color?: string | null;
  /** Mouse no terminal desta conexão (menu, PuTTY ou Windows Terminal); ausente = usa a preferência global. */
  terminal_mouse?: TerminalMouseMode | null;
  /** Programas podem copiar por OSC 52 nesta conexão; ausente = usa a preferência global. */
  terminal_clipboard?: boolean | null;
  /** Sempre selecionar com o mouse nesta conexão; ausente = usa a preferência global. */
  terminal_force_select?: boolean | null;
  /** Gravar a sessão em arquivo de log: ausente = usa a preferência global. */
  session_log?: boolean | null;
  /** Formato do log desta conexão; ausente = usa a preferência global. */
  log_format?: LogFormat | null;
  /** Limpar sozinho os logs antigos desta conexão (30 dias, 500 MB no total). */
  log_cleanup?: boolean;
  /** Script de inicialização: linhas digitadas na sessão sempre que o terminal inicia (inclusive ao reconectar). */
  startup_script?: string | null;
  /** Esquema de cores do terminal (id embutido ou `ext:<nome>`); ausente = o das Preferências (em pasta: a pasta não define). */
  terminal_scheme?: string | null;
  /** Túneis (port forwarding) desta conexão; abrem com a sessão (os remotos só quando o usuário os abre). Não são herdados nem importados. */
  forwards?: Forward[];
}

/**
 * Túnel local (-L: porta local → host:porta visto pelo servidor), dinâmico (-D: proxy SOCKS5 local) ou remoto
 * (-R: o SERVIDOR escuta uma porta e leva cada conexão a um destino deste computador).
 */
export interface Forward {
  kind: "local" | "dynamic" | "remote";
  /** Porta onde escuta: neste computador (local, dinâmico) ou no servidor (remoto). */
  bind_port: number;
  /** Endereço de escuta no servidor (só remoto). Vazio/ausente = 127.0.0.1. */
  bind_host?: string;
  /** Destino: visto pelo servidor (local) ou por este computador (remoto). */
  dest_host?: string;
  dest_port?: number;
}

/** Resultado de abrir um túnel: `error` vazio = escutando. */
export interface ForwardStatus {
  forward: Forward;
  error: string | null;
  /** Fechado pelo usuário (pode ser reaberto); sem erro e sem isto, está escutando. */
  closed: boolean;
  /** Aberto só para esta sessão (não está salvo na conexão); some quando a sessão acaba ou reconecta. */
  adhoc: boolean;
}

export type Node = Folder | Connection;

export type CmdError =
  | { kind: "host_key_unknown"; host: string; port: number; fingerprint: string }
  | { kind: "host_key_changed"; host: string; port: number; expected: string; got: string }
  | { kind: "passphrase_required"; path: string }
  | { kind: "vault_locked" }
  | { kind: "auth_failed" }
  | { kind: "auth_cancelled" }
  | { kind: "message"; message: string };

/** Sincronização por pasta compartilhada. */
export interface SyncStatus { configured: boolean; dir: string; last_sync: string | null; dir_ok: boolean }
export interface SyncSummary {
  added_here: number; updated_here: number; removed_here: number; pushed: number;
  scripts_from_remote: number; conflicts: string[];
}
export interface SyncReport { summary: SyncSummary; last_sync: string }

export interface ImportReport {
  imported: number;
  skipped_non_ssh: number;
  unsupported_ssh1: number;
  passwords_decrypted: number;
  passwords_failed: number;
  folder_defaults: number;
  /** Avisos da importação (o que foi ignorado ou aproximado). */
  warnings: string[];
}

export type Source = { kind: "own" } | { kind: "folder"; id: string; name: string };
export interface Resolved<T> {
  value: T;
  source: Source;
}

/** Valores efetivos (com herança) de uma conexão, calculados no backend. */
export interface Effective {
  user: Resolved<string>;
  port: Resolved<number>;
  auth: Resolved<AuthDefaults>;
  jump_host: Resolved<string | null>;
  auto_reconnect: Resolved<boolean>;
  startup_script: Resolved<string>;
  /** Esquema do terminal efetivo ("" = o das Preferências). */
  terminal_scheme: Resolved<string>;
  /** Host completo usado para conectar. */
  host: Resolved<string>;
}

/** O que uma conexão nova em certa pasta herdaria (null = nenhuma pasta define). */
export interface FolderView {
  user: Resolved<string> | null;
  port: Resolved<number> | null;
  auth: Resolved<AuthDefaults> | null;
  jump_host: Resolved<string> | null;
  auto_reconnect: Resolved<boolean> | null;
  startup_script: Resolved<string> | null;
  terminal_scheme: Resolved<string> | null;
  host_prefix: Resolved<string> | null;
  host_suffix: Resolved<string> | null;
}

export type MergeMode = "add_only" | "add_and_update";

export interface MergeSummary {
  added_folders: number;
  added_connections: number;
  updated_folders: number;
  updated_connections: number;
  unchanged: number;
  id_conflicts: number;
  secrets_to_store: number;
}

export interface ImportPreview {
  report: ImportReport;
  summary: MergeSummary;
  needs_vault: boolean;
}

import type { TerminalMouseMode } from "./lib/terminal-mouse";

/** Log legível (texto sem escapes) ou bruto (os bytes do terminal). */
export type LogFormat = "text" | "raw";

/** Tema da interface: id do catálogo (`dark`, `nord`…), `ext:<nome>` (arquivo importado), `custom` ou `system`. */
export type ThemePref = string;
export type CommandAssistMode = "off" | "session" | "saved";
export type CommandScope = "connection" | "global";
export type CommandSort = "recent" | "frequent";

/** Preferências do usuário (espelha `store::Settings` no backend). */
export interface Settings {
  /** Pergunta antes de fechar uma aba com sessão conectada. */
  confirm_close_session: boolean;
  /** Tema da interface; "system" segue o do sistema operacional. */
  theme: ThemePref;
  /** Cores do tema «personalizado» (usado quando `theme` é "custom"). */
  custom_theme?: { kind: "dark" | "light"; bg: string; fg: string; accent: string } | null;
  /** Id do esquema de cores do terminal, ou "auto" (o padrão do tema atual). */
  terminal_scheme: string;
  /** Tamanho da fonte do terminal, em pontos. */
  terminal_font_size: number;
  /** Família tipográfica do terminal (id em FONT_FAMILIES). */
  terminal_font_family: string;
  /** Mouse no terminal: menu, estilo PuTTY ou estilo Windows Terminal. */
  terminal_mouse: TerminalMouseMode;
  /** Programas do terminal podem copiar para a área de transferência (OSC 52, só gravação). */
  terminal_clipboard: boolean;
  /** Sempre selecionar com o mouse, ignorando o relato de mouse dos programas de tela cheia. */
  terminal_force_select: boolean;
  /** Assistente de comandos: desligado, só em memória ou guardado neste computador. */
  command_assist: CommandAssistMode;
  /** De onde vêm as sugestões: a própria conexão ou o histórico global. */
  command_scope: CommandScope;
  /** Ordem das sugestões e do autocompletar (Ctrl+Espaço): mais recentes ou mais usados. */
  command_sort: CommandSort;
  /** Gravar cada sessão em um arquivo de log (padrão: ligado). */
  session_log: boolean;
  /** Formato dos logs. */
  log_format: LogFormat;
  /** Pasta dos logs; vazio = a pasta padrão do aplicativo. */
  log_dir: string;
}

/** Comando salvo para enviar à sessão ativa. */
export interface Snippet {
  id: string;
  name: string;
  command: string;
  /** Aperta Enter depois de enviar (executa). Desligado, o texto só aparece no prompt. */
  run: boolean;
}

/** Pergunta do servidor na autenticação interativa (senha, código do 2FA…). */
export interface PromptRequest {
  /** Identifica a pergunta ao responder (`session_answer`). */
  id: string;
  host: string;
  user: string;
  name: string;
  instructions: string;
  prompts: { prompt: string; echo: boolean }[];
}
