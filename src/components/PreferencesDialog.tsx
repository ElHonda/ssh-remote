import { useEffect, useSyncExternalStore } from "react";
import { useSettings } from "../lib/settings-context";
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from "../lib/settings";
import { SCHEMES, resolveScheme } from "../lib/terminal-schemes";
import type { ThemePref } from "../types";
import { MOUSE_MODES } from "../lib/terminal-mouse";
import { commandHistory } from "../lib/history-store";
import type { CommandAssistMode } from "../types";

const ASSIST_MODES: { id: CommandAssistMode; label: string; hint: string }[] = [
  { id: "saved", label: "Lembrar neste computador", hint: "O histórico fica guardado entre uma abertura e outra do aplicativo." },
  { id: "session", label: "Só enquanto o aplicativo está aberto", hint: "Nada é gravado em disco; ao fechar, o histórico some." },
  { id: "off", label: "Desligado", hint: "Sem sugestões e sem lembrar o que você digita." },
];

const THEME_OPTIONS: { id: ThemePref; label: string }[] = [
  { id: "dark", label: "Escuro" },
  { id: "light", label: "Claro" },
  { id: "system", label: "Sistema" },
];

/** Amostra do esquema escolhido: texto, cores ANSI e seleção, como ficaria no terminal. */
function SchemePreview({ id, size }: { id: string; size: number }) {
  const { theme } = useSettings();
  const c = resolveScheme(id, theme).colors;
  const sample = [c.red, c.green, c.yellow, c.blue, c.magenta, c.cyan];
  return (
    <div className="scheme-preview" data-testid="scheme-preview" style={{ background: c.background, color: c.foreground, fontSize: Math.min(size, 16) }}>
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
  onClose: () => void;
}

export function PreferencesDialog({ vault, onForgetVault, onClearHistory, onClose }: PrefsProps) {
  const { settings, update } = useSettings();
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

        <div className="prefs-cols">
          <div className="prefs-col">
          <section>
            <h4>Aparência</h4>
            <div className="fld">
              <span className="lbl">Tema</span>
              <div className="seg" role="radiogroup" aria-label="Tema">
                {THEME_OPTIONS.map((o) => (
                  <button
                    key={o.id} type="button" role="radio" aria-checked={settings.theme === o.id}
                    className={settings.theme === o.id ? "on" : ""} onClick={() => update({ theme: o.id })}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
              {settings.theme === "system" && <p className="hint">Acompanha o tema do sistema operacional.</p>}
            </div>
          </section>
          <section>
            <h4>Terminal</h4>
            <div className="grid-eq">
              <label>Esquema de cores
                <select value={settings.terminal_scheme} onChange={(e) => update({ terminal_scheme: e.target.value })}>
                  <option value="auto">Automático (segue o tema)</option>
                  {SCHEMES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </label>
              <label>Tamanho da fonte
                <input
                  type="number" min={MIN_FONT_SIZE} max={MAX_FONT_SIZE} value={settings.terminal_font_size}
                  onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= MIN_FONT_SIZE && n <= MAX_FONT_SIZE) update({ terminal_font_size: n }); }}
                />
              </label>
            </div>
            <SchemePreview id={settings.terminal_scheme} size={settings.terminal_font_size} />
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
            <h4>Sessões</h4>
            <label className="check">
              <input type="checkbox" checked={settings.confirm_close_session} onChange={(e) => update({ confirm_close_session: e.target.checked })} />
              Perguntar antes de fechar uma sessão ativa
            </label>
          </section>
          </div>
          <div className="prefs-col">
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
                <label className="check">
                  <input type="checkbox" checked={settings.command_up_list} onChange={(e) => update({ command_up_list: e.target.checked })} />
                  <span>Prévia: <b>↑</b> abre a lista de comandos lembrados <small className="hint">(com algo digitado ou na linha vazia; desligado, o ↑ vai ao histórico do servidor)</small></span>
                </label>
                <div className="assist-clear">
                  <span className="hint">{remembered === 0 ? "Nenhum comando lembrado." : `${remembered} ${remembered === 1 ? "comando lembrado" : "comandos lembrados"}.`}</span>
                  <button type="button" disabled={remembered === 0} onClick={onClearHistory}>Apagar histórico</button>
                </div>
              </>
            )}
            <p className="hint">
              Sugere comandos que <b>você já digitou</b> (texto cinza depois do cursor; <b>→</b> completa; <b>↑</b> (opção de prévia) escolhe entre os que começam igual).
              Tudo fica <b>neste computador</b> e o aplicativo <b>nunca escreve nada no servidor</b> além do que você digitaria. Senhas e comandos com
              segredos não são lembrados.
            </p>
          </section>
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
        </div>

        <div className="actions"><button type="button" className="primary" onClick={onClose}>Fechar</button></div>
      </div>
    </div>
  );
}
