import { validateScript } from "./startup-script";
import { NO_INHERIT, type AuthDefaults, type AuthMethod, type Connection, type FolderDefaults, type FolderView, type Resolved } from "../types";

/** Estado de edição dos padrões de uma pasta: cada campo tem um "definir nesta pasta". */
export interface DefaultsForm {
  userOn: boolean;
  user: string;
  portOn: boolean;
  port: number;
  authOn: boolean;
  authMethod: AuthMethod;
  keyPath: string;
  /** Há (ou haverá) uma senha da pasta no cofre. */
  password: string;
  jumpOn: boolean;
  jump: string;
  autoOn: boolean;
  auto: boolean;
  scriptOn: boolean;
  script: string;
}

export const emptyDefaultsForm = (): DefaultsForm => ({
  userOn: false, user: "",
  portOn: false, port: 22,
  authOn: false, authMethod: "password", keyPath: "", password: "",
  jumpOn: false, jump: "",
  autoOn: false, auto: true,
  scriptOn: false, script: "",
});

export function formFromDefaults(d: FolderDefaults | undefined): DefaultsForm {
  const f = emptyDefaultsForm();
  if (!d) return f;
  if (d.user != null) { f.userOn = true; f.user = d.user; }
  if (d.port != null) { f.portOn = true; f.port = d.port; }
  if (d.auth) { f.authOn = true; f.authMethod = d.auth.method; f.keyPath = d.auth.key_path ?? ""; }
  if (d.jump_host != null) { f.jumpOn = true; f.jump = d.jump_host; }
  if (d.auto_reconnect != null) { f.autoOn = true; f.auto = d.auto_reconnect; }
  if (d.startup_script != null) { f.scriptOn = true; f.script = d.startup_script; }
  return f;
}

/**
 * Padrões a gravar na pasta. `folderId` é a chave da senha da pasta no cofre; `hasSecret` indica
 * que já existe uma (mantida quando o campo de senha fica em branco).
 */
export function defaultsFromForm(f: DefaultsForm, folderId: string, hasSecret: boolean): FolderDefaults {
  let auth: AuthDefaults | null = null;
  if (f.authOn) {
    auth = f.authMethod === "key"
      ? { method: "key", key_path: f.keyPath.trim() || null, secret_ref: null }
      : f.authMethod === "agent"
        ? { method: "agent", key_path: null, secret_ref: null }
        // Interativo também guarda a senha (opcional): ela responde sozinha ao pedido de senha do servidor.
        : { method: f.authMethod === "interactive" ? "interactive" : "password", key_path: null, secret_ref: f.password !== "" || hasSecret ? folderId : null };
  }
  return {
    user: f.userOn ? f.user.trim() : null,
    port: f.portOn ? f.port : null,
    auth,
    jump_host: f.jumpOn && f.jump ? f.jump : null,
    auto_reconnect: f.autoOn ? f.auto : null,
    startup_script: f.scriptOn && f.script.trim() !== "" ? f.script : null,
  };
}

/**
 * O que fazer com a senha da pasta no cofre: undefined = manter, "" = remover, texto = nova.
 * Vale para autenticação por senha e interativa; qualquer outra escolha (ou campo desligado) remove a senha.
 */
export function folderPasswordAction(f: DefaultsForm): string | undefined {
  if (!f.authOn || (f.authMethod !== "password" && f.authMethod !== "interactive")) return "";
  return f.password === "" ? undefined : f.password;
}

export function validateDefaultsForm(f: DefaultsForm): string | null {
  if (f.userOn && !f.user.trim()) return "Informe o usuário padrão (ou desmarque)";
  if (f.portOn && (!Number.isInteger(f.port) || f.port < 1 || f.port > 65535)) return "Porta padrão inválida (1–65535)";
  if (f.authOn && f.authMethod === "key" && !f.keyPath.trim()) return "Escolha o arquivo da chave padrão";
  if (f.jumpOn && !f.jump) return "Escolha o jump host padrão (ou desmarque)";
  if (f.scriptOn) { const e = validateScript(f.script); if (e) return e; }
  return null;
}

export const authSummary = (a: AuthDefaults | null | undefined): string =>
  !a ? "—" : a.method === "agent" ? "Agente SSH" : a.method === "interactive" ? "Interativa (o servidor pergunta)" : a.method === "key" ? `Chave ${a.key_path ?? ""}`.trim() : "Senha";

/** Texto de origem de um valor herdado, para exibir sob o campo. */
export function inheritedHint<T>(view: Resolved<T> | null | undefined, show: (v: T) => string): string {
  if (!view) return "Nenhuma pasta define este valor: vale o da conexão.";
  const where = view.source.kind === "folder" ? `«${view.source.name}»` : "a conexão";
  return `Herdado de ${where}: ${show(view.value)}`;
}

/** Dica curta (tooltip) de onde vem um valor herdado, para não ocupar espaço no formulário. */
export function inheritedTitle<T>(view: Resolved<T> | null | undefined): string {
  if (!view) return "Nenhuma pasta define este valor: vale o da conexão.";
  return view.source.kind === "folder" ? `Herdado da pasta «${view.source.name}»` : "Valor da própria conexão";
}

export const viewField = <K extends keyof FolderView>(view: FolderView | null, key: K): FolderView[K] | null =>
  view ? view[key] : null;

/**
 * Valida o formulário de conexão. `inheritsUser`: o usuário virá de uma pasta que o define, então
 * o campo próprio pode ficar vazio. Porta herdada também dispensa a porta própria.
 */
export function validateConnection(c: Connection, inheritsUser = false): string | null {
  const inh = c.inherit ?? NO_INHERIT;
  if (!c.name.trim()) return "Informe um nome";
  if (!c.host.trim()) return "Informe o host";
  if (!inh.port && (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535)) return "Porta inválida (1–65535)";
  if (!inheritsUser && !c.user.trim()) return "Informe o usuário";
  if (!inh.startup_script) { const e = validateScript(c.startup_script); if (e) return e; }
  return null;
}
