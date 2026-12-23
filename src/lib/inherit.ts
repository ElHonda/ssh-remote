import { validateScript } from "./startup-script";
import { validDistroName } from "./wsl";
import { NO_INHERIT, type AuthDefaults, type AuthMethod, type Connection, type FolderDefaults, type Forward, type FolderView, type Resolved } from "../types";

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
  schemeOn: boolean;
  scheme: string;
  prefixOn: boolean;
  prefix: string;
  suffixOn: boolean;
  suffix: string;
}

export const emptyDefaultsForm = (): DefaultsForm => ({
  userOn: false, user: "",
  portOn: false, port: 22,
  authOn: false, authMethod: "password", keyPath: "", password: "",
  jumpOn: false, jump: "",
  autoOn: false, auto: true,
  scriptOn: false, script: "",
  schemeOn: false, scheme: "",
  prefixOn: false, prefix: "",
  suffixOn: false, suffix: "",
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
  if (d.terminal_scheme) { f.schemeOn = true; f.scheme = d.terminal_scheme; }
  if (d.host_prefix != null) { f.prefixOn = true; f.prefix = d.host_prefix; }
  if (d.host_suffix != null) { f.suffixOn = true; f.suffix = d.host_suffix; }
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
    terminal_scheme: f.schemeOn && f.scheme !== "" ? f.scheme : null,
    host_prefix: f.prefixOn && f.prefix.trim() !== "" ? f.prefix.trim() : null,
    host_suffix: f.suffixOn && f.suffix.trim() !== "" ? f.suffix.trim() : null,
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
  if (f.prefixOn) { const e = hostPartProblem(f.prefix, "prefixo"); if (e) return e; }
  if (f.suffixOn) { const e = hostPartProblem(f.suffix, "sufixo"); if (e) return e; }
  return null;
}

/** Prefixo/sufixo de host: só caracteres de nome de máquina ou IP (letras, números, ponto, hífen, dois-pontos e sublinhado). */
export function hostPartProblem(text: string, what: "prefixo" | "sufixo"): string | null {
  const t = text.trim();
  if (t === "") return null; // vazio = sem prefixo/sufixo
  if (t.length > 100) return `O ${what} do host é grande demais.`;
  if (!/^[A-Za-z0-9._:-]+$/.test(t)) return `O ${what} do host só pode ter letras, números, ponto, hífen e dois-pontos.`;
  return null;
}

/** O host que será usado: prefixo + o que a conexão guarda + sufixo (com «completar pela pasta» ligado). */
export function completedHost(own: string, prefix: string | null | undefined, suffix: string | null | undefined): string {
  return `${prefix ?? ""}${own.trim()}${suffix ?? ""}`;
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

/** Endereço de escuta no servidor para túnel remoto (vazio/ausente → 127.0.0.1). */
export function listenHost(f: Forward): string {
  const h = (f.bind_host ?? "").trim();
  return h || "127.0.0.1";
}

/** Texto curto de um túnel (ex.: «127.0.0.1:8080 → db:5432», «SOCKS5 em 127.0.0.1:1080» ou «servidor 127.0.0.1:9000 → localhost:3000»). */
export function describeForward(f: Forward): string {
  if (f.kind === "dynamic") return `SOCKS5 em 127.0.0.1:${f.bind_port}`;
  const dest = `${f.dest_host ?? ""}:${f.dest_port ?? ""}`;
  return f.kind === "remote" ? `servidor ${listenHost(f)}:${f.bind_port} → ${dest}` : `127.0.0.1:${f.bind_port} → ${dest}`;
}

/** O endereço é deste próprio computador (localhost, 127.x.x.x, ::1)? */
export function isLoopbackHost(host: string | undefined): boolean {
  const h = (host ?? "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "::1" || /^127(\.\d{1,3}){3}$/.test(h);
}

/** Um túnel remoto cujo destino não é este computador: o servidor passará a alcançar a rede daqui (pede confirmação). */
export const remoteReachesNetwork = (f: Forward): boolean => f.kind === "remote" && !isLoopbackHost(f.dest_host);

/** Túnel remoto cuja escuta no servidor não é só localhost (0.0.0.0, IP, etc.): a porta fica alcançável de fora. */
export const remoteBindExposesNetwork = (f: Forward): boolean => f.kind === "remote" && !isLoopbackHost(listenHost(f));

/** Precisa confirmar antes de abrir: destino fora do loopback ou escuta exposta no servidor. */
export const remoteNeedsConfirm = (f: Forward): boolean => remoteReachesNetwork(f) || remoteBindExposesNetwork(f);

/** O endereço de escuta aceita nome ou IP (letras, dígitos e `. : _ - [ ] *`, até 253); vazio vale (= 127.0.0.1). */
export const bindHostOk = (h: string | undefined): boolean => {
  const t = (h ?? "").trim();
  return t === "" || (t.length <= 253 && /^[A-Za-z0-9._:\-[\]*]+$/.test(t));
};

/** Erro de configuração dos túneis (texto para o usuário) ou null. A porta local (local e SOCKS5) e a do servidor (remoto) são espaços separados. */
export function validateForwards(list: Forward[] | undefined): string | null {
  const seenLocal = new Set<number>();
  const seenRemote = new Set<number>();
  const portOk = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 65535;
  for (const f of list ?? []) {
    const remote = f.kind === "remote";
    if (!portOk(f.bind_port)) return remote ? "Túnel remoto: a porta no servidor deve ser entre 1 e 65535" : "Túnel: a porta local deve ser entre 1 e 65535";
    const seen = remote ? seenRemote : seenLocal;
    if (seen.has(f.bind_port)) return remote ? `Túnel remoto: a porta ${f.bind_port} do servidor aparece em mais de um túnel` : `Túnel: a porta local ${f.bind_port} aparece em mais de um túnel`;
    seen.add(f.bind_port);
    if (remote && !bindHostOk(f.bind_host)) return `Túnel remoto da porta ${f.bind_port}: o endereço de escuta é inválido (use um nome ou IP, como 127.0.0.1 ou 0.0.0.0)`;
    if (f.kind !== "dynamic") {
      if (!(f.dest_host ?? "").trim()) return `Túnel da porta ${f.bind_port}: informe o host de destino`;
      if (!portOk(f.dest_port)) return `Túnel da porta ${f.bind_port}: a porta de destino deve ser entre 1 e 65535`;
    }
  }
  return null;
}

/**
 * Valida o formulário de conexão. `inheritsUser`: o usuário virá de uma pasta que o define, então
 * o campo próprio pode ficar vazio. Porta herdada também dispensa a porta própria.
 */
export function validateConnection(c: Connection, inheritsUser = false): string | null {
  const inh = c.inherit ?? NO_INHERIT;
  if (!c.name.trim()) return "Informe um nome";
  if (c.protocol === "wsl") {
    // Distribuição local: sem host remoto, porta, usuário, autenticação nem túneis.
    if (!c.host.trim()) return "Escolha a distribuição do WSL";
    if (!validDistroName(c.host)) return "Nome de distribuição inválido";
    if (!inh.startup_script) { const e = validateScript(c.startup_script); if (e) return e; }
    return null;
  }
  if (!c.host.trim()) return "Informe o host";
  if (!inh.port && (!Number.isInteger(c.port) || c.port < 1 || c.port > 65535)) return "Porta inválida (1–65535)";
  if (!inheritsUser && !c.user.trim()) return "Informe o usuário";
  if (!inh.startup_script) { const e = validateScript(c.startup_script); if (e) return e; }
  return validateForwards(c.forwards);
}
