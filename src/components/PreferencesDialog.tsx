import { useEffect, useState, useSyncExternalStore } from "react";
import { usePicker } from "../lib/picker-context";
import { api } from "../lib/api";
import { useConfirm } from "../lib/confirm-context";
import { formatSize } from "../lib/sftp";
import type { LogFormat } from "../types";
import { SyncSection } from "./SyncSection";
import { useSettings } from "../lib/settings-context";
import { FONT_FAMILIES, MAX_FONT_SIZE, MIN_FONT_SIZE, fontStack } from "../lib/settings";
import { allSchemes, resolveScheme } from "../lib/terminal-schemes";
import { ThemePicker } from "./ThemePicker";
import { subscribeThemes, themesRevision } from "../lib/external-themes";
import { MOUSE_MODES } from "../lib/terminal-mouse";
import { commandHistory } from "../lib/history-store";
import type { CommandAssistMode } from "../types";

const ASSIST_MODES: { id: CommandAssistMode; label: string; hint: string }[] = [
  { id: "saved", label: "Lembrar neste computador", hint: "O histórico fica guardado entre uma abertura e outra do aplicativo." },
  { id: "session", label: "Só enquanto o aplicativo está aberto", hint: "Nada é gravado em disco; ao fechar, o histórico some." },
  { id: "off", label: "Desligado", hint: "Sem sugestões e sem lembrar o que você digita." },
];

type PrefsTab = "appearance" | "terminal" | "assistant" | "logs" | "sync" | "security";
const TABS: { id: PrefsTab; label: string }[] = [
  { id: "appearance", label: "Aparência" },
  { id: "terminal", label: "Terminal" },
  { id: "assistant", label: "Assistente de comandos" },
  { id: "logs", label: "Logs das sessões" },
  { id: "sync", label: "Sincronização" },
  { id: "security", label: "Segurança" },
];

const LOG_FORMATS: { id: LogFormat; label: string; hint: string }[] = [
  { id: "text", label: "Legível", hint: "Texto limpo, sem os códigos de cor e de cursor; telas cheias (vim, less…) não são gravadas." },
  { id: "raw", label: "Bruto", hint: "Os bytes exatamente como o terminal recebeu, com os códigos de controle (serve para reproduzir a sessão)." },
];


/** Amostra do esquema escolhido: texto, cores ANSI e seleção, como ficaria no terminal. */
function SchemePreview({ id, size, family }: { id: string; size: number; family: string }) {
  const { theme } = useSettings();
  const c = resolveScheme(id, theme).colors;
  const sample = [c.red, c.green, c.yellow, c.blue, c.magenta, c.cyan];
  return (
    <div
      className="scheme-preview" data-testid="scheme-preview"
      style={{ background: c.background, color: c.foreground, fontSize: Math.min(size, 16), fontFamily: fontStack(family) }}
    >
      <div><span style={{ color: c.green }}>deploy@web-01</span>:<span style={{ color: c.blue }}>~</span>$ ls -la</div>
      <div>
        <span style={{ color: c.blue }}>logs/</span>{"  "}
        <span style={{ color: c.cyan }}>app.sock</span>{"  "}
        <span style={{ background: c.selectionBackground }}>backup.tar.gz</span>
      </div>
      <div className="swatch-line">{sample.map((col) => <i key={col} style={{ background: col }} />)}<i className="cursor" style={{ background: c.cursor }} /></div>
    </div>
  );
}

interface PrefsProps {
  /** Estado do cofre de senhas (para a seção de segurança). */
  vault: { exists: boolean; unlocked: boolean; remembered: boolean };
  onForgetVault: () => void;
  onClearHistory: () => void;
  /** Abre a tela «Comandos lembrados». */
  onManageCommands: () => void;
  /** Pede o desbloqueio do cofre (a sincronização guarda a senha nele). */
  ensureVault: () => Promise<boolean>;
  /** Recarrega as conexões depois de uma sincronização. */
  onSynced: () => Promise<void>;
  onClose: () => void;
}

export function PreferencesDialog({ vault, onForgetVault, onClearHistory, onManageCommands, ensureVault, onSynced, onClose }: PrefsProps) {
  const { settings, update } = useSettings();
  const confirm = useConfirm();
  const pick = usePicker();
  const [tab, setTab] = useState<PrefsTab>("appearance");
  const [logs, setLogs] = useState<{ dir: string; files: number; bytes: number } | null>(null);
  const [logsError, setLogsError] = useState<string | null>(null);
  const refreshLogs = () => void api.logsInfo().then(setLogs).catch(() => setLogs(null));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(refreshLogs, [settings.log_dir]);
  useSyncExternalStore(subscribeThemes, themesRevision); // a lista de esquemas do terminal inclui os de temas importados
  const remembered = useSyncExternalStore((cb) => commandHistory.onChange(cb), () => commandHistory.size());

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal wide prefs" role="dialog" aria-labelledby="prefs-title">
        <h3 id="prefs-title">Preferências</h3>

        <div className="prefs-layout">
          <div className="prefs-tabs" role="tablist" aria-label="Seções das preferências" aria-orientation="vertical">
            {TABS.map((t) => (
              <button
                key={t.id} type="button" role="tab" id={`prefs-tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`prefs-panel-${t.id}`}
                className={tab === t.id ? "on" : ""} onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="prefs-body">
          {tab === "appearance" && (
            <div className="prefs-panel" role="tabpanel" id="prefs-panel-appearance" aria-labelledby="prefs-tab-appearance">
          <section>
            <h4>Tema da interface</h4>
            <ThemePicker />
            <p className="hint">
              {settings.theme === "system"
                ? "Acompanha o tema do sistema operacional (SSH Remote escuro ou claro). Vale para a árvore, os menus e o resto da interface; não obriga o esquema do terminal."
                : "Vale para a árvore, os menus e o resto da interface. O esquema de cores do terminal é escolhido à parte, abaixo."}
            </p>
          </section>
          <section>
            <h4>Cores e fonte do terminal</h4>
            <div className="grid-eq">
              <label>Esquema de cores
                <select value={settings.terminal_scheme} onChange={(e) => update({ terminal_scheme: e.target.value })}>
                  <option value="auto">Automático (segue o tema)</option>
                  {allSchemes().map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
              <label>Tamanho da fonte
                <input
                  type="number" min={MIN_FONT_SIZE} max={MAX_FONT_SIZE} value={settings.terminal_font_size}
                  onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= MIN_FONT_SIZE && n <= MAX_FONT_SIZE) update({ terminal_font_size: n }); }}
                />
              </label>
            </div>
            <label>Família da fonte
              <select value={settings.terminal_font_family} onChange={(e) => update({ terminal_font_family: e.target.value })}>
                {FONT_FAMILIES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
            </label>
            <p className="hint">
              <b>Automático</b> usa o esquema claro ou escuro do SSH Remote conforme o tema da interface.
              Um esquema fixo (ex.: Nord) mantém o terminal independente do tema da interface.
            </p>
            <SchemePreview id={settings.terminal_scheme} size={settings.terminal_font_size} family={settings.terminal_font_family} />
          </section>
            </div>
          )}
          {tab === "terminal" && (
            <div className="prefs-panel" role="tabpanel" id="prefs-panel-terminal" aria-labelledby="prefs-tab-terminal">
          <section>
            <h4>Mouse</h4>
            <div className="fld">
              <span className="lbl">Mouse no terminal</span>
              <div className="mouse-modes" role="radiogroup" aria-label="Mouse no terminal">
                {MOUSE_MODES.map((m) => (
                  <label key={m.id} className={"mouse-mode" + (settings.terminal_mouse === m.id ? " on" : "")}>
                    <input type="radio" name="terminal-mouse" checked={settings.terminal_mouse === m.id} onChange={() => update({ terminal_mouse: m.id })} />
                    <span><b>{m.label}</b><small>{m.hint}</small></span>
                  </label>
                ))}
              </div>
              <p className="hint">Em qualquer modo, <b>Shift + botão direito</b> abre o menu completo (Duplicar, Buscar, Fechar aba…).</p>
            </div>
          </section>
          <section>
            <h4>Programas de tela cheia (sbx claude, vim, tmux)</h4>
            <label className="check">
              <input type="checkbox" checked={settings.terminal_clipboard} onChange={(e) => update({ terminal_clipboard: e.target.checked })} />
              Permitir que programas copiem para a área de transferência
            </label>
            <p className="hint">É como o <b>sbx claude</b>, o <b>vim</b> e o <b>tmux</b> copiam o que você seleciona neles (sequência OSC 52). O app só <b>grava</b>: nenhum programa consegue ler o que você copiou. Cada cópia avisa na aba.</p>
            <label className="check">
              <input type="checkbox" checked={settings.terminal_force_select} onChange={(e) => update({ terminal_force_select: e.target.checked })} />
              Sempre selecionar com o mouse
            </label>
            <p className="hint">Programas de tela cheia costumam <b>capturar o mouse</b>, e aí arrastar não seleciona (só <b>Shift + arrastar</b>). Ligando esta opção, o app ignora esse pedido: a seleção e os modos de mouse acima valem sempre, e os cliques deixam de chegar ao programa.</p>
          </section>
          <section>
            <h4>Sessões</h4>
            <label className="check">
              <input type="checkbox" checked={settings.confirm_close_session} onChange={(e) => update({ confirm_close_session: e.target.checked })} />
              Perguntar antes de fechar uma sessão ativa
            </label>
          </section>
            </div>
          )}
          {tab === "assistant" && (
            <div className="prefs-panel" role="tabpanel" id="prefs-panel-assistant" aria-labelledby="prefs-tab-assistant">
          <section>
            <h4>Assistente de comandos</h4>
            <div className="mouse-modes" role="radiogroup" aria-label="Assistente de comandos">
              {ASSIST_MODES.map((m) => (
                <label key={m.id} className={"mouse-mode" + (settings.command_assist === m.id ? " on" : "")}>
                  <input type="radio" name="command-assist" checked={settings.command_assist === m.id} onChange={() => update({ command_assist: m.id })} />
                  <span><b>{m.label}</b><small>{m.hint}</small></span>
                </label>
              ))}
            </div>
            {settings.command_assist !== "off" && (
              <>
                <label>Histórico usado nas sugestões
                  <select value={settings.command_scope} onChange={(e) => update({ command_scope: e.target.value as "connection" | "global" })}>
                    <option value="connection">Da própria conexão (recomendado)</option>
                    <option value="global">De todas as conexões</option>
                  </select>
                </label>
                <label>Ordem das sugestões e do autocompletar
                  <select value={settings.command_sort} onChange={(e) => update({ command_sort: e.target.value as "recent" | "frequent" })}>
                    <option value="recent">Mais recentes primeiro</option>
                    <option value="frequent">Mais usados primeiro</option>
                  </select>
                </label>
              </>
            )}
            {/* Gerenciar e apagar valem mesmo com o assistente desligado: o que já foi lembrado continua no disco. */}
            <div className="assist-clear">
              <span className="hint">{remembered === 0 ? "Nenhum comando lembrado." : `${remembered} ${remembered === 1 ? "comando lembrado" : "comandos lembrados"}.`}</span>
              <span className="log-actions">
                <button type="button" onClick={onManageCommands}>Gerenciar comandos…</button>
                <button type="button" disabled={remembered === 0} onClick={onClearHistory}>Apagar histórico</button>
              </span>
            </div>
            <p className="hint">
              Sugere comandos que <b>você já digitou</b> (texto cinza depois do cursor; <b>→</b> completa; <b>Ctrl+Espaço</b> abre o <b>autocompletar</b>, com os comandos de todas as conexões). As setas <b>↑ ↓</b> continuam sendo do terminal (o histórico do próprio shell).
              Tudo fica <b>neste computador</b> e o aplicativo <b>nunca escreve nada no servidor</b> além do que você digitaria. Senhas e comandos com
              segredos não são lembrados.
            </p>
          </section>
            </div>
          )}
          {tab === "logs" && (
            <div className="prefs-panel" role="tabpanel" id="prefs-panel-logs" aria-labelledby="prefs-tab-logs">
          <section>
            <h4>Logs das sessões</h4>
            <label className="check">
              <input type="checkbox" checked={settings.session_log} onChange={(e) => update({ session_log: e.target.checked })} />
              Gravar cada sessão em um arquivo de log
            </label>
            {settings.session_log && (
              <>
                <div className="fld">
                  <span className="lbl">Formato</span>
                  <div className="seg" role="radiogroup" aria-label="Formato do log">
                    {LOG_FORMATS.map((o) => (
                      <button
                        key={o.id} type="button" role="radio" aria-checked={settings.log_format === o.id} title={o.hint}
                        className={settings.log_format === o.id ? "on" : ""} onClick={() => update({ log_format: o.id })}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  <p className="hint">{LOG_FORMATS.find((o) => o.id === settings.log_format)?.hint}</p>
                </div>
                <div className="fld">
                  <span className="lbl">Pasta dos logs</span>
                  <div className="grid2 keyrow">
                    <input readOnly aria-label="Pasta dos logs" value={logs?.dir ?? ""} />
                    <button type="button" onClick={async () => {
                      const p = await pick.openDir({ title: "Pasta dos logs", defaultPath: logs?.dir, purpose: "logs" });
                      if (p) update({ log_dir: p });
                    }}>Escolher…</button>
                  </div>
                  {settings.log_dir !== "" && <div><button type="button" onClick={() => update({ log_dir: "" })}>Usar a pasta padrão</button></div>}
                </div>
                <div className="assist-clear">
                  <span className="hint">{logs === null ? "" : logs.files === 0 ? "Nenhum log ainda." : `${logs.files} ${logs.files === 1 ? "arquivo" : "arquivos"}, ${formatSize(logs.bytes)}.`}</span>
                  <span className="log-actions">
                    <button type="button" onClick={() => void api.logsOpenFolder().catch((e) => setLogsError(String(e?.message ?? e)))}>Abrir pasta</button>
                    <button
                      type="button" disabled={!logs || logs.files === 0}
                      onClick={async () => {
                        const ok = (await confirm({
                          tone: "danger", title: "Apagar todos os logs?",
                          message: <>Os <b>{logs?.files}</b> arquivos de log de <b>todas as conexões</b> serão apagados deste computador. Isso não pode ser desfeito. Sessões abertas agora continuam gravando.</>,
                          confirmLabel: "Apagar logs",
                        })).ok;
                        if (ok) { await api.logsDelete(); refreshLogs(); }
                      }}
                    >
                      Apagar todos…
                    </button>
                  </span>
                </div>
                {logsError && <p className="error" role="alert">{logsError}</p>}
              </>
            )}
            <p className="hint">
              O log guarda o que <b>aparece no terminal</b> (inclusive resultados de comandos, que podem conter dados sensíveis). Fica
              <b> só neste computador</b>, com acesso restrito ao seu usuário. Senhas digitadas sem eco não são gravadas. Cada conexão pode
              ligar, desligar ou trocar o formato, e escolher a <b>limpeza automática</b> (30 dias e 500 MB no total); sem essa opção
              nada é apagado sozinho.
            </p>
          </section>
            </div>
          )}
          {tab === "sync" && (
            <div className="prefs-panel" role="tabpanel" id="prefs-panel-sync" aria-labelledby="prefs-tab-sync">
              <SyncSection ensureVault={ensureVault} onSynced={onSynced} />
            </div>
          )}
          {tab === "security" && (
            <div className="prefs-panel" role="tabpanel" id="prefs-panel-security" aria-labelledby="prefs-tab-security">
          <section>
            <h4>Segurança</h4>
            {vault.remembered ? (
              <>
                <p className="hint">A senha mestra está guardada no <b>cofre do sistema</b>: o cofre de senhas abre sozinho ao iniciar o aplicativo.</p>
                <div><button type="button" onClick={onForgetVault}>Esquecer a senha guardada</button></div>
              </>
            ) : (
              <p className="hint">
                Para não digitar a senha mestra toda vez, marque <b>Lembrar neste computador</b> ao desbloquear o cofre. Ela fica no cofre do sistema
                (Credential Manager, Keychain ou Secret Service), protegida pela sua conta.
              </p>
            )}
          </section>
            </div>
          )}
          </div>
        </div>

        <div className="actions"><button type="button" className="primary" onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}
