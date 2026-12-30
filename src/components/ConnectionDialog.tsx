import { useEffect, useRef, useState } from "react";
import { ColorSwatches } from "./ColorSwatches";
import { MOUSE_MODES, isMouseMode } from "../lib/terminal-mouse";
import { usePicker } from "../lib/picker-context";
import { NO_INHERIT, type AuthMethod, type Connection, type Folder, type Forward, type FolderView, type Inherit } from "../types";
import type { FolderOption } from "../lib/tree";
import { api, asCmdError } from "../lib/api";
import { distroLabel, type WslInfo } from "../lib/wsl";
import { validateScript } from "../lib/startup-script";
import {
  completedHost, defaultsFromForm, folderPasswordAction, formFromDefaults, inheritedTitle,
  validateConnection, validateDefaultsForm, viewField, type DefaultsForm,
} from "../lib/inherit";
import { InheritToggle } from "./InheritToggle";
import { allSchemes } from "../lib/terminal-schemes";
import { useHelp } from "../lib/help-context";

type ConnTab = "general" | "access" | "terminal" | "tunnels" | "logs";
const CONN_TABS: { id: ConnTab; label: string }[] = [
  { id: "general", label: "Geral" },
  { id: "access", label: "Acesso" },
  { id: "terminal", label: "Terminal" },
  { id: "tunnels", label: "Túneis" },
  { id: "logs", label: "Logs" },
];
/** Conexão WSL não tem acesso (usuário, porta, senha, chave, salto) nem túneis. */
const WSL_HIDDEN_TABS: ConnTab[] = ["access", "tunnels"];

/** Em qual aba está o campo de que fala a mensagem de erro (para levar o usuário até ela). */
export function tabForError(message: string): ConnTab {
  if (/t[uú]nel|t[uú]neis/i.test(message)) return "tunnels";
  if (/script|linhas|controle|mouse/i.test(message)) return "terminal";
  if (/usu[aá]rio|porta|chave|senha|jump|passphrase|autentica/i.test(message)) return "access";
  return "general";
}

interface Placement {
  /** Pasta atual/destino (null = raiz). */
  parentId: string | null;
  /** Pastas disponíveis como destino. */
  folders: FolderOption[];
}

export type DialogTarget =
  | (Placement & { kind: "connection"; value: Connection; isNew: boolean; hasSecret: boolean; connectAfter?: boolean })
  | (Placement & { kind: "folder"; value: Folder; isNew: boolean; hasSecret: boolean });

export interface SaveResult {
  node: Connection | Folder;
  /** undefined = manter; "" = remover; texto = nova senha. (Da conexão, ou da pasta no caso de pastas.) */
  password?: string;
  parentId: string | null;
  connectAfter: boolean;
}

interface Props {
  target: DialogTarget;
  onSave: (r: SaveResult) => void;
  onCancel: () => void;
  /** Candidatas a jump host. */
  connections: Connection[];
}

export function newConnection(): Connection {
  return {
    kind: "connection", id: crypto.randomUUID(), name: "", host: "", port: 22, user: "",
    protocol: "ssh2", description: "", panel: "", secret_ref: null, key_path: null,
    use_agent: false, jump_host: null, auto_reconnect: false, inherit: { ...NO_INHERIT },
  };
}

export function newFolder(): Folder {
  return { kind: "folder", id: crypto.randomUUID(), name: "", children: [], defaults: {} };
}

/** Escolher um arquivo .sh e entregar o texto ao campo (para o usuário revisar antes de salvar). */
function useScriptLoader() {
  const pick = usePicker();
  const [scriptError, setScriptError] = useState<string | null>(null);
  const loadScript = async (apply: (text: string) => void) => {
    setScriptError(null);
    try {
      const p = await pick.openFile({ title: "Arquivo de script (.sh)", filters: [{ name: "Scripts", extensions: ["sh", "bash", "txt"] }, { name: "Todos os arquivos", extensions: [] }], purpose: "script" });
      if (!p) return;
      const text = await api.readScriptFile(p);
      const err = validateScript(text);
      if (err) { setScriptError(err); return; }
      apply(text);
    } catch (raw) {
      const e = asCmdError(raw);
      setScriptError(e.kind === "message" ? e.message : "Não foi possível ler o arquivo");
    }
  };
  return { scriptError, loadScript };
}

function FolderSelect({ value, folders, onChange }: { value: string | null; folders: FolderOption[]; onChange: (v: string | null) => void }) {
  return (
    <label>Pasta
      <select value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">(raiz)</option>
        {folders.map((f) => (
          <option key={f.id} value={f.id}>{" ".repeat(f.depth)}{f.name}</option>
        ))}
      </select>
    </label>
  );
}

function JumpSelect({ value, connections, exclude, disabled, title, onChange }: {
  value: string | null; connections: Connection[]; exclude?: string; disabled?: boolean; title?: string; onChange: (v: string | null) => void;
}) {
  return (
    <select value={value ?? ""} disabled={disabled} title={title} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Nenhum (direto)</option>
      {connections.filter((x) => x.id !== exclude).map((x) => (
        <option key={x.id} value={x.id}>{x.name} ({x.host})</option>
      ))}
    </select>
  );
}

export function ConnectionDialog({ target, onSave, onCancel, connections }: Props) {
  if (target.kind === "folder") return <FolderForm target={target} onSave={onSave} onCancel={onCancel} connections={connections} />;
  return <ConnectionForm target={target} onSave={onSave} onCancel={onCancel} connections={connections} />;
}

// ---------------------------------------------------------------------------------------------
// Pasta: nome, local e os padrões que as conexões abaixo podem herdar.
// ---------------------------------------------------------------------------------------------

function FolderForm({ target, onSave, onCancel, connections }: Props & { target: Extract<DialogTarget, { kind: "folder" }> }) {
  const pick = usePicker();
  const [name, setName] = useState(target.value.name);
  const [parentId, setParentId] = useState(target.parentId);
  const [f, setF] = useState<DefaultsForm>(() => formFromDefaults(target.value.defaults));
  const [color, setColor] = useState<string | null>(target.value.color ?? null);
  const [error, setError] = useState<string | null>(null);
  const { scriptError, loadScript } = useScriptLoader();
  const help = useHelp();
  const set = <K extends keyof DefaultsForm>(k: K, v: DefaultsForm[K]) => setF((p) => ({ ...p, [k]: v }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateDefaultsForm(f);
    if (err) return setError(err);
    onSave({
      node: { ...target.value, name: name.trim(), color, defaults: defaultsFromForm(f, target.value.id, target.hasSecret) },
      password: folderPasswordAction(f),
      parentId,
      connectAfter: false,
    });
  };

  return (
    <div className="modal-backdrop">
      <form className="modal wide" onSubmit={submit}>
        <h3>{target.isNew ? "Nova pasta" : "Editar pasta"}</h3>
        <label>Nome<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
        <FolderSelect value={parentId} folders={target.folders} onChange={setParentId} />
        <div className="fld-color">
          <span className="lbl">Cor (Herdar = pasta de cima; Nenhuma = sem cor; conexões de dentro herdam se também estiverem em Herdar)</span>
          <ColorSwatches value={color} onPick={setColor} />
        </div>

        <div className="defaults-box">
          <h4>Padrões da pasta</h4>
          <p className="hint">
            Valem para as conexões abaixo que marcarem “Herdar da pasta”. Pastas de dentro podem definir os seus.{" "}
            <button type="button" className="link" onClick={() => help.openManual({ chapterId: "heranca" })}>Saiba mais</button>
          </p>

          <div className="defrow">
            <label className="check"><input type="checkbox" checked={f.userOn} onChange={(e) => set("userOn", e.target.checked)} /> Usuário</label>
            <input disabled={!f.userOn} value={f.user} onChange={(e) => set("user", e.target.value)} placeholder="deploy" />
          </div>
          <div className="defrow">
            <label className="check"><input type="checkbox" checked={f.portOn} onChange={(e) => set("portOn", e.target.checked)} /> Porta</label>
            <input type="number" disabled={!f.portOn} value={f.port} onChange={(e) => set("port", Number(e.target.value))} />
          </div>

          <div className="defrow top">
            <label className="check"><input type="checkbox" checked={f.authOn} onChange={(e) => set("authOn", e.target.checked)} /> Autenticação</label>
            <div className="stack">
              <div className={"seg" + (f.authOn ? "" : " off")}>
                {(["password", "key", "agent", "interactive"] as AuthMethod[]).map((m) => (
                  <button key={m} type="button" disabled={!f.authOn} className={f.authMethod === m ? "on" : ""} onClick={() => set("authMethod", m)}>
                    {m === "password" ? "Senha" : m === "key" ? "Chave" : m === "agent" ? "Agente" : "Interativa"}
                  </button>
                ))}
              </div>
              {f.authOn && (f.authMethod === "password" || f.authMethod === "interactive") && (
                <input type="password" value={f.password} onChange={(e) => set("password", e.target.value)}
                  placeholder={target.hasSecret ? "•••••• (em branco mantém a atual)" : f.authMethod === "interactive" ? "Senha da pasta (opcional)" : "Senha da pasta"} />
              )}
              {f.authOn && f.authMethod === "interactive" && (
                <p className="hint">O servidor pergunta (senha, código do 2FA…). A senha guardada, se houver, responde sozinha ao pedido de senha.</p>
              )}
              {f.authOn && f.authMethod === "key" && (
                <div className="grid2 keyrow">
                  <input readOnly value={f.keyPath} placeholder="~/.ssh/id_ed25519" />
                  <button type="button" onClick={async () => {
                    const p = await pick.openFile({ title: "Chave privada", defaultPath: "~/.ssh", purpose: "chave" });
                    if (p) set("keyPath", p);
                  }}>Escolher…</button>
                </div>
              )}
            </div>
          </div>

          <div className="defrow">
            <label className="check"><input type="checkbox" checked={f.jumpOn} onChange={(e) => set("jumpOn", e.target.checked)} /> Jump host</label>
            <JumpSelect value={f.jump || null} connections={connections} disabled={!f.jumpOn} onChange={(v) => set("jump", v ?? "")} />
          </div>
          <div className="defrow">
            <label className="check"><input type="checkbox" checked={f.autoOn} onChange={(e) => set("autoOn", e.target.checked)} /> Reconexão</label>
            <label className="check sub">
              <input type="checkbox" disabled={!f.autoOn} checked={f.auto} onChange={(e) => set("auto", e.target.checked)} />
              reconectar automaticamente se a conexão cair
            </label>
          </div>
          <div className="defrow">
            <label className="check"><input type="checkbox" checked={f.schemeOn} onChange={(e) => set("schemeOn", e.target.checked)} /> Esquema do terminal</label>
            <select aria-label="Esquema do terminal padrão" disabled={!f.schemeOn} value={f.scheme} onChange={(e) => set("scheme", e.target.value)}>
              <option value="">Escolha o esquema…</option>
              {allSchemes().map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div className="defrow">
            <label className="check"><input type="checkbox" checked={f.prefixOn} onChange={(e) => set("prefixOn", e.target.checked)} /> Prefixo do host</label>
            <input aria-label="Prefixo do host" disabled={!f.prefixOn} value={f.prefix} onChange={(e) => set("prefix", e.target.value)} placeholder="10.51.10." spellCheck={false} />
          </div>
          <div className="defrow">
            <label className="check"><input type="checkbox" checked={f.suffixOn} onChange={(e) => set("suffixOn", e.target.checked)} /> Sufixo do host</label>
            <input aria-label="Sufixo do host" disabled={!f.suffixOn} value={f.suffix} onChange={(e) => set("suffix", e.target.value)} placeholder=".corp.local" spellCheck={false} />
          </div>
          {(f.prefixOn || f.suffixOn) && (
            <p className="hint">As conexões desta pasta que marcarem «Completar o host com o prefixo/sufixo da pasta» guardam só a parte do meio (ex.: <b>{f.prefixOn ? f.prefix : ""}21{f.suffixOn ? f.suffix : ""}</b> para «21»).</p>
          )}

          <div className="defrow top">
            <label className="check"><input type="checkbox" checked={f.scriptOn} onChange={(e) => set("scriptOn", e.target.checked)} /> Script de inicialização</label>
            <textarea
              aria-label="Script de inicialização padrão" rows={4} spellCheck={false} disabled={!f.scriptOn} value={f.script}
              onChange={(e) => set("script", e.target.value)} placeholder={"cd /var/www\nsource venv/bin/activate"}
            />
            <button type="button" disabled={!f.scriptOn} onClick={() => void loadScript((t) => set("script", t))}>Carregar de um arquivo .sh…</button>
            {scriptError && <p className="error" role="alert">{scriptError}</p>}
          </div>
        </div>

        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="primary" disabled={!name.trim()}>Salvar</button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Conexão: cada campo herdável tem "Herdar da pasta".
// ---------------------------------------------------------------------------------------------

function ConnectionForm({ target, onSave, onCancel, connections }: Props & { target: Extract<DialogTarget, { kind: "connection" }> }) {
  const pick = usePicker();
  const [c, setC] = useState<Connection>(target.value);
  const [parentId, setParentId] = useState(target.parentId);
  const [connectAfter, setConnectAfter] = useState(target.connectAfter ?? false);
  const [wsl, setWsl] = useState<WslInfo | null>(null);
  useEffect(() => { let live = true; void api.wslDistros().then((i) => { if (live) setWsl(i); }).catch(() => undefined); return () => { live = false; }; }, []);
  const isWsl = c.protocol === "wsl";
  /** Muda o tipo: ao virar WSL, o host passa a ser o nome da distribuição (a padrão, se o atual não for uma). */
  const setProtocol = (p: Connection["protocol"]) => {
    setC((prev) => {
      if (p === "wsl" && !(wsl?.distros ?? []).some((d) => d.name === prev.host)) {
        const first = wsl?.distros.find((d) => d.default) ?? wsl?.distros[0];
        return { ...prev, protocol: p, host: first?.name ?? "" };
      }
      return { ...prev, protocol: p };
    });
    if (p === "wsl" && (tab === "access" || tab === "tunnels")) setTab("general");
  };
  const [method, setMethod] = useState<AuthMethod>(target.value.use_agent ? "agent" : target.value.interactive ? "interactive" : target.value.key_path ? "key" : "password");
  const useKey = method === "key";
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { scriptError, loadScript } = useScriptLoader();
  const [tab, setTab] = useState<ConnTab>("general");
  /** O usuário mexeu em «completar o host pela pasta»: deixa de valer o padrão automático. */
  const hostTouched = useRef(false);
  const [view, setView] = useState<FolderView | null>(null);
  const set = <K extends keyof Connection>(k: K, v: Connection[K]) => setC((p) => ({ ...p, [k]: v }));
  const inh: Inherit = c.inherit ?? NO_INHERIT;
  const setInh = (k: keyof Inherit, v: boolean) => setC((p) => ({ ...p, inherit: { ...(p.inherit ?? NO_INHERIT), [k]: v } }));

  // O que a pasta escolhida (e as de cima) definem; recalculado ao trocar de pasta.
  useEffect(() => {
    let live = true;
    void api.folderView(parentId).then((v) => {
      if (!live) return;
      setView(v);
      // Conexão nova numa pasta que define prefixo/sufixo: já completa o host por ela (dá para desmarcar).
      if (target.isNew && !hostTouched.current) setInh("host", !!(v?.host_prefix || v?.host_suffix));
    }).catch(() => { if (live) setView(null); });
    return () => { live = false; };
  }, [parentId]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Connection = {
      ...c, name: c.name.trim(), host: c.host.trim(), user: c.user.trim(), inherit: inh,
      key_path: useKey ? c.key_path || null : null, use_agent: method === "agent", interactive: method === "interactive", jump_host: c.jump_host || null,
      startup_script: (c.startup_script ?? "").trim() ? c.startup_script : null,
      terminal_scheme: c.terminal_scheme || null,
      forwards: (c.forwards ?? []).length ? c.forwards : undefined,
    };
    if (next.protocol === "wsl") {
      // Distribuição local: nada de salto, túneis nem host completado pela pasta.
      next.inherit = { ...inh, host: false };
      next.jump_host = null;
      next.forwards = undefined;
    }
    // O erro leva o usuário até a aba do campo (o formulário tem abas).
    const fail = (msg: string) => { setTab(tabForError(msg)); setError(msg); };
    if (!inh.auth && useKey && !next.key_path) return fail("Escolha o arquivo da chave privada");
    const err = validateConnection(next, inh.user && !!viewField(view, "user"));
    if (err) return fail(err);
    let pw: string | undefined;
    if (!inh.auth) {
      if ((method !== "password" && method !== "interactive") || clearPassword) pw = "";
      else if (password) pw = password;
    }
    // pw undefined = senha atual mantida; "" = removida; texto = nova senha no cofre.
    next.secret_ref = pw === undefined ? c.secret_ref ?? null : pw === "" ? null : next.id;
    onSave({ node: next, password: pw, parentId, connectAfter });
  };

  /** Prefixo e sufixo de host que a pasta escolhida define (a conexão guarda só o meio). */
  const hostPrefix = viewField(view, "host_prefix")?.value ?? "";
  const hostSuffix = viewField(view, "host_suffix")?.value ?? "";
  const hasHostParts = hostPrefix !== "" || hostSuffix !== "";

  /** Com "Herdar da pasta" ligado, os campos mostram o valor da pasta (desabilitados), sem textos explicativos. */
  const inheritedAuth = inh.auth ? viewField(view, "auth")?.value ?? null : null;
  const shownMethod: AuthMethod = inh.auth ? inheritedAuth?.method ?? "password" : method;

  return (
    <div className="modal-backdrop">
      <form className="modal wide conn" onSubmit={submit}>
        <h3>{target.isNew ? "Nova conexão" : "Editar conexão"}</h3>
        <div className="prefs-layout">
          <div className="prefs-tabs" role="tablist" aria-label="Seções da conexão" aria-orientation="vertical">
            {CONN_TABS.filter((t) => !(isWsl && WSL_HIDDEN_TABS.includes(t.id))).map((t) => (
              <button
                key={t.id} type="button" role="tab" id={`conn-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`conn-panel-${t.id}`}
                className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="prefs-body">
            {tab === "general" && (
              <div className="prefs-panel" role="tabpanel" id="conn-panel-general" aria-labelledby="conn-tab-general">
            <label>Nome<input autoFocus value={c.name} onChange={(e) => set("name", e.target.value)} /></label>
            <div className="grid-eq">
              <FolderSelect value={parentId} folders={target.folders} onChange={setParentId} />
              <label>Protocolo
                <select value={c.protocol} onChange={(e) => setProtocol(e.target.value as Connection["protocol"])}>
                  <option value="ssh2">SSH-2 (padrão)</option>
                  <option value="ssh1">SSH-1 (não suportado)</option>
                  {(wsl?.available || isWsl) && <option value="wsl">WSL (neste computador)</option>}
                </select>
              </label>
            </div>
            {isWsl ? (
              <label>Distribuição
                <select aria-label="Distribuição do WSL" value={c.host} onChange={(e) => set("host", e.target.value)}>
                  {!(wsl?.distros ?? []).some((d) => d.name === c.host) && <option value={c.host}>{c.host ? `${c.host} (não encontrada)` : "Escolha…"}</option>}
                  {(wsl?.distros ?? []).map((d) => <option key={d.name} value={d.name}>{distroLabel(d)}</option>)}
                </select>
                <p className="hint">Abre um shell dessa distribuição numa aba, sem SSH. Só no Windows.</p>
              </label>
            ) : inh.host && hasHostParts ? (
              <div className="fld">
                <span className="lbl">Host (só a parte que falta)</span>
                <div className="host-group" title={inheritedTitle(viewField(view, "host_prefix") ?? viewField(view, "host_suffix"))}>
                  {hostPrefix && <span className="affix" data-testid="host-prefix">{hostPrefix}</span>}
                  <input aria-label="Host" value={c.host} onChange={(e) => set("host", e.target.value)} placeholder="21" />
                  {hostSuffix && <span className="affix" data-testid="host-suffix">{hostSuffix}</span>}
                </div>
                <p className="hint">Conecta em <b data-testid="host-full">{completedHost(c.host, hostPrefix, hostSuffix)}</b></p>
              </div>
            ) : (
              <label>Host<input value={c.host} onChange={(e) => set("host", e.target.value)} placeholder="10.0.0.1" /></label>
            )}
            {!isWsl && (hasHostParts || inh.host) && (
              <label className="check" title="O host desta conexão guarda só o meio; o começo e o fim vêm da pasta">
                <input type="checkbox" checked={inh.host} onChange={(e) => { hostTouched.current = true; setInh("host", e.target.checked); }} />
                Completar o host com o prefixo/sufixo da pasta
              </label>
            )}
            <label>Descrição<input value={c.description} onChange={(e) => set("description", e.target.value)} /></label>
            <div className="fld-color">
              <span className="lbl">Cor (Herdar = pasta; Nenhuma = sem cor, mesmo dentro de pasta colorida)</span>
              <ColorSwatches value={c.color} onPick={(id) => set("color", id)} />
            </div>
              </div>
            )}
            {tab === "access" && (
              <div className="prefs-panel" role="tabpanel" id="conn-panel-access" aria-labelledby="conn-tab-access">
            <div className="grid-eq">
              <div className="fld">
                <div className="fld-head"><span>Usuário</span><InheritToggle checked={inh.user} onChange={(v) => setInh("user", v)} /></div>
                <input
                  disabled={inh.user} value={inh.user ? viewField(view, "user")?.value ?? "" : c.user} onChange={(e) => set("user", e.target.value)}
                  title={inh.user ? inheritedTitle(viewField(view, "user")) : undefined}
                />
              </div>
              <div className="fld">
                <div className="fld-head"><span>Porta</span><InheritToggle checked={inh.port} onChange={(v) => setInh("port", v)} /></div>
                <input
                  type="number" disabled={inh.port} value={inh.port ? viewField(view, "port")?.value ?? c.port : c.port} onChange={(e) => set("port", Number(e.target.value))}
                  title={inh.port ? inheritedTitle(viewField(view, "port")) : undefined}
                />
              </div>
            </div>

            <div className="fld-head"><span className="lbl">Autenticação</span><InheritToggle checked={inh.auth} onChange={(v) => setInh("auth", v)} /></div>
            <div className="seg" aria-disabled={inh.auth} title={inh.auth ? inheritedTitle(viewField(view, "auth")) : undefined}>
              <button type="button" disabled={inh.auth} className={shownMethod === "password" ? "on" : ""} onClick={() => setMethod("password")}>Senha</button>
              <button type="button" disabled={inh.auth} className={shownMethod === "key" ? "on" : ""} onClick={() => setMethod("key")}>Chave privada</button>
              <button type="button" disabled={inh.auth} className={shownMethod === "agent" ? "on" : ""} onClick={() => setMethod("agent")}>Agente SSH</button>
              <button type="button" disabled={inh.auth} className={shownMethod === "interactive" ? "on" : ""} onClick={() => setMethod("interactive")}>Interativa</button>
            </div>
            {shownMethod === "agent" ? (
              <p className="hint">Usa as chaves carregadas no agente SSH (SSH_AUTH_SOCK no Linux/macOS; no Windows, o serviço “OpenSSH Authentication Agent” ou o Pageant).</p>
            ) : shownMethod === "key" ? (
              <div className="grid2 keyrow">
                <input readOnly disabled={inh.auth} value={(inh.auth ? inheritedAuth?.key_path : c.key_path) ?? ""} placeholder="~/.ssh/id_ed25519" />
                <button type="button" disabled={inh.auth} onClick={async () => {
                  const p = await pick.openFile({ title: "Chave privada", defaultPath: "~/.ssh", purpose: "chave" });
                  if (p) set("key_path", p);
                }}>Escolher…</button>
              </div>
            ) : (
              <>
                <label>{shownMethod === "interactive" ? "Senha (opcional)" : "Senha"}
                  {inh.auth ? (
                    // Herdada: o mesmo campo, desabilitado e sem mostrar a senha da pasta.
                    <input type="password" disabled value="" placeholder="••••••••" aria-label="Senha herdada da pasta" />
                  ) : (
                    <input type="password" value={password} disabled={clearPassword} onChange={(e) => setPassword(e.target.value)}
                      placeholder={target.hasSecret ? "•••••• (em branco mantém a atual)" : ""} />
                  )}
                </label>
                {!inh.auth && target.hasSecret && (
                  <label className="check"><input type="checkbox" checked={clearPassword} onChange={(e) => setClearPassword(e.target.checked)} /> Remover senha salva</label>
                )}
                {!inh.auth && (
                  <p className="hint">
                    {method === "interactive"
                      ? "O servidor pergunta (senha, código do 2FA…). A senha guardada, se houver, responde sozinha ao pedido de senha; o resto é perguntado a cada conexão."
                      : "Guardada no cofre criptografado."}
                  </p>
                )}
              </>
            )}

            <div className="fld">
              <div className="fld-head"><span>Jump host (opcional)</span><InheritToggle checked={inh.jump_host} onChange={(v) => setInh("jump_host", v)} /></div>
              <JumpSelect
                value={(inh.jump_host ? viewField(view, "jump_host")?.value ?? null : c.jump_host) ?? null}
                connections={connections} exclude={c.id} disabled={inh.jump_host} onChange={(v) => set("jump_host", v)}
                title={inh.jump_host ? inheritedTitle(viewField(view, "jump_host")) : undefined}
              />
            </div>


              </div>
            )}
            {tab === "terminal" && (
              <div className="prefs-panel" role="tabpanel" id="conn-panel-terminal" aria-labelledby="conn-tab-terminal">
            <label>Mouse no terminal desta conexão
              <select
                value={isMouseMode(c.terminal_mouse) ? c.terminal_mouse : ""}
                onChange={(e) => set("terminal_mouse", isMouseMode(e.target.value) ? e.target.value : null)}
              >
                <option value="">Usar a preferência global</option>
                {MOUSE_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            <label>Programas copiarem para a área de transferência (OSC 52)
              <select
                value={typeof c.terminal_clipboard === "boolean" ? String(c.terminal_clipboard) : ""}
                onChange={(e) => set("terminal_clipboard", e.target.value === "" ? null : e.target.value === "true")}
              >
                <option value="">Usar a preferência global</option>
                <option value="true">Permitir</option>
                <option value="false">Bloquear</option>
              </select>
            </label>
            <label>Selecionar com o mouse em programas de tela cheia
              <select
                value={typeof c.terminal_force_select === "boolean" ? String(c.terminal_force_select) : ""}
                onChange={(e) => set("terminal_force_select", e.target.value === "" ? null : e.target.value === "true")}
              >
                <option value="">Usar a preferência global</option>
                <option value="true">Sempre selecionar (ignora o mouse do programa)</option>
                <option value="false">Deixar o programa usar o mouse</option>
              </select>
            </label>
            <div className="fld-head check-row">
              <label className="check" title={inh.auto_reconnect ? inheritedTitle(viewField(view, "auto_reconnect")) : undefined}>
                <input type="checkbox" disabled={inh.auto_reconnect} checked={inh.auto_reconnect ? (viewField(view, "auto_reconnect")?.value ?? false) : c.auto_reconnect === true}
                  onChange={(e) => set("auto_reconnect", e.target.checked)} />
                Reconectar automaticamente se a conexão cair
              </label>
              <InheritToggle checked={inh.auto_reconnect} onChange={(v) => setInh("auto_reconnect", v)} />
            </div>

            <div className="fld">
              <div className="fld-head"><span>Esquema de cores do terminal</span><InheritToggle checked={inh.terminal_scheme} onChange={(v) => setInh("terminal_scheme", v)} /></div>
              <select
                aria-label="Esquema de cores do terminal" disabled={inh.terminal_scheme}
                value={inh.terminal_scheme ? viewField(view, "terminal_scheme")?.value ?? "" : c.terminal_scheme ?? ""}
                onChange={(e) => set("terminal_scheme", e.target.value || null)}
                title={inh.terminal_scheme ? inheritedTitle(viewField(view, "terminal_scheme")) : undefined}
              >
                <option value="">Usar o das Preferências</option>
                {allSchemes().map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
              <p className="hint">Útil para destacar um ambiente (por exemplo, produção com fundo avermelhado). Com «Herdar da pasta», vale o esquema da pasta mais próxima que define um.</p>
            </div>

            <div className="fld">
              <div className="fld-head"><span>Script de inicialização</span><InheritToggle checked={inh.startup_script} onChange={(v) => setInh("startup_script", v)} /></div>
              <textarea
                aria-label="Script de inicialização" rows={4} spellCheck={false} disabled={inh.startup_script}
                value={inh.startup_script ? viewField(view, "startup_script")?.value ?? "" : c.startup_script ?? ""}
                onChange={(e) => set("startup_script", e.target.value)}
                title={inh.startup_script ? inheritedTitle(viewField(view, "startup_script")) : undefined}
                placeholder={"cd /var/www\nsource venv/bin/activate"}
              />
              <div className="log-actions">
                <button type="button" disabled={inh.startup_script} onClick={() => void loadScript((t) => set("startup_script", t))}>Carregar de um arquivo .sh…</button>
              </div>
              {scriptError && <p className="error" role="alert">{scriptError}</p>}
              <p className="hint">Cada linha é digitada na sessão quando o terminal inicia e a cada reconexão. Não coloque senhas aqui.</p>
            </div>
              </div>
            )}
            {tab === "tunnels" && (
              <div className="prefs-panel" role="tabpanel" id="conn-panel-tunnels" aria-labelledby="conn-tab-tunnels">
                <p className="hint">
                  Túneis <b>Local</b> e <b>SOCKS5</b> abrem <b>junto com a sessão</b> e fecham com ela. Escutam só <b>neste computador</b> (127.0.0.1), então outras máquinas da rede não os usam.
                  Os <b>Remotos</b> mudam o <b>servidor</b> (ele passa a escutar uma porta), então ficam <b>fechados</b> até você abri-los na lista de túneis da sessão (o selo <b>⇄</b>).
                </p>
                {(c.forwards ?? []).map((f, i) => {
                  const upd = (patch: Partial<Forward>) => set("forwards", (c.forwards ?? []).map((x, j) => (j === i ? { ...x, ...patch } : x)));
                  const num = (v: string) => (v === "" ? 0 : Number(v));
                  return (
                    <fieldset className="fwd-card" role="group" aria-label={`Túnel ${i + 1}`} key={i}>
                      <div className="fwd-grid">
                        <label className="fwd-kind">Tipo
                          <select aria-label="Tipo do túnel" value={f.kind} onChange={(e) => upd({ kind: e.target.value === "dynamic" ? "dynamic" : e.target.value === "remote" ? "remote" : "local" })}>
                            <option value="local">Local: leva uma porta daqui a um serviço</option>
                            <option value="dynamic">SOCKS5: proxy que sai pelo servidor</option>
                            <option value="remote">Remoto: o servidor escuta uma porta e leva a um destino daqui</option>
                          </select>
                        </label>
                        {f.kind === "remote" && (
                          <label className="fwd-host">Endereço de escuta no servidor
                            <input aria-label="Endereço de escuta no servidor" placeholder="127.0.0.1" spellCheck={false} value={f.bind_host ?? ""} onChange={(e) => upd({ bind_host: e.target.value })} />
                          </label>
                        )}
                        {f.kind !== "dynamic" && (
                          <label className="fwd-host">{f.kind === "remote" ? "Destino neste computador, como ele o enxerga" : "Endereço do serviço, como o servidor o enxerga"}
                            <input aria-label="Host de destino" placeholder="ex.: db.interno ou 127.0.0.1" spellCheck={false} value={f.dest_host ?? ""} onChange={(e) => upd({ dest_host: e.target.value })} />
                          </label>
                        )}
                        <label className="fwd-port">{f.kind === "remote" ? "Porta no servidor" : "Porta neste computador"}
                          <input aria-label={f.kind === "remote" ? "Porta no servidor" : "Porta local"} type="number" min={1} max={65535} placeholder="ex.: 5433" value={f.bind_port || ""} onChange={(e) => upd({ bind_port: num(e.target.value) })} />
                        </label>
                        {f.kind !== "dynamic" && (
                          <label className="fwd-port">{f.kind === "remote" ? "Porta do destino" : "Porta do serviço"}
                            <input aria-label="Porta de destino" type="number" min={1} max={65535} placeholder="ex.: 5432" value={f.dest_port || ""} onChange={(e) => upd({ dest_port: num(e.target.value) })} />
                          </label>
                        )}
                      </div>
                      <p className="hint fwd-sum">
                        {f.kind === "local"
                          ? <>Quem conectar em <code>127.0.0.1:{f.bind_port || "…"}</code> neste computador chega em <code>{f.dest_host?.trim() || "…"}:{f.dest_port || "…"}</code>, <b>a partir do servidor</b>. Para um serviço que roda no próprio servidor, use <code>127.0.0.1</code>.</>
                          : f.kind === "remote"
                            ? <>Quem conectar em <code>{(f.bind_host ?? "").trim() || "127.0.0.1"}:{f.bind_port || "…"}</code> <b>no servidor</b> chega em <code>{f.dest_host?.trim() || "…"}:{f.dest_port || "…"}</code>, <b>a partir deste computador</b>. Vazio ou <code>127.0.0.1</code> = só o servidor; <code>0.0.0.0</code> = todas as interfaces, <b>mas só se</b> o sshd tiver <code>GatewayPorts clientspecified</code> (ou <code>yes</code>): sem isso ele ignora o endereço e escuta só em localhost. Com um IP específico o app confere e avisa; com <code>0.0.0.0</code> ele não tem como saber. Este túnel <b>não abre sozinho</b>: abra-o na lista de túneis da sessão.</>
                            : <>Configure o navegador ou o programa para usar o proxy SOCKS5 <code>127.0.0.1:{f.bind_port || "…"}</code>; o tráfego sai pelo servidor.</>}
                      </p>
                      {f.kind === "remote" && (
                        <p className="hint fwd-warn" role="note">
                          <b>Atenção:</b> um túnel remoto deixa quem alcança <code>{(f.bind_host ?? "").trim() || "127.0.0.1"}:{f.bind_port || "…"}</code> no servidor chegar a <code>{f.dest_host?.trim() || "o destino"}</code> a partir deste computador. Use só com servidores em que você confia.
                        </p>
                      )}
                      <button type="button" className="fwd-remove" aria-label={`Remover túnel ${i + 1}`} onClick={() => set("forwards", (c.forwards ?? []).filter((_, j) => j !== i))}>Remover túnel</button>
                    </fieldset>
                  );
                })}
                <div>
                  <button type="button" onClick={() => set("forwards", [...(c.forwards ?? []), { kind: "local", bind_port: 0, dest_host: "", dest_port: 0 }])}>Adicionar túnel</button>
                </div>
              </div>
            )}
            {tab === "logs" && (
              <div className="prefs-panel" role="tabpanel" id="conn-panel-logs" aria-labelledby="conn-tab-logs">
            <label>Log da sessão
              <select
                value={c.session_log === true ? "on" : c.session_log === false ? "off" : ""}
                onChange={(e) => set("session_log", e.target.value === "on" ? true : e.target.value === "off" ? false : null)}
              >
                <option value="">Usar a preferência global</option>
                <option value="on">Gravar</option>
                <option value="off">Não gravar</option>
              </select>
            </label>
            {c.session_log !== false && (
              <>
                <label>Formato do log
                  <select value={c.log_format ?? ""} onChange={(e) => set("log_format", e.target.value === "raw" || e.target.value === "text" ? e.target.value : null)}>
                    <option value="">Usar a preferência global</option>
                    <option value="text">Legível (texto sem códigos do terminal)</option>
                    <option value="raw">Bruto (bytes do terminal)</option>
                  </select>
                </label>
                <label className="check" title="Apaga, ao abrir o aplicativo e ao conectar, os logs desta conexão com mais de 30 dias e o que passar de 500 MB no total (os mais antigos primeiro). Desligado, nada é apagado sozinho.">
                  <input type="checkbox" checked={c.log_cleanup === true} onChange={(e) => set("log_cleanup", e.target.checked)} />
                  Limpar logs antigos desta conexão (30 dias, 500 MB)
                </label>
              </>
            )}

              </div>
            )}
          </div>
        </div>
        <label className="check"><input type="checkbox" checked={connectAfter} onChange={(e) => setConnectAfter(e.target.checked)} /> Conectar ao salvar</label>
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="primary">{connectAfter ? "Salvar e conectar" : "Salvar"}</button>
        </div>
      </form>
    </div>
  );
}
