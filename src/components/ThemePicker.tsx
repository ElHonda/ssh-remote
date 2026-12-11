import { useState, useSyncExternalStore } from "react";
import { usePicker } from "../lib/picker-context";
import { api, asCmdError } from "../lib/api";
import { useConfirm } from "../lib/confirm-context";
import { useSettings } from "../lib/settings-context";
import { lastThemeListing, reloadExternalThemes, subscribeThemes, themesRevision } from "../lib/external-themes";
import { BUILTIN_THEMES, CUSTOM_ID, DEFAULT_CUSTOM, externalThemes, normalizeHex, swatchOf, themeVars, type CustomTheme } from "../lib/themes";

/** O que `deriveTokens` ajustou, em português. */
const ADJUSTED_LABEL: Record<string, string> = {
  bg: "o fundo", fg: "o texto", muted: "o texto secundário", accent: "o destaque", ok: "a cor de sucesso", warn: "a cor de aviso",
  tipo: "o tipo (claro/escuro), que segue o fundo escolhido",
};

interface Card { id: string; label: string; external?: boolean }

function Swatch({ id }: { id: string }) {
  if (id === "system") {
    const [d, l] = [swatchOf("dark"), swatchOf("light")];
    return <span className="theme-swatch" aria-hidden="true" style={{ background: `linear-gradient(135deg, ${d.bg} 50%, ${l.bg} 50%)` }}><i style={{ background: d.accent }} /><i style={{ background: l.accent }} /></span>;
  }
  const s = swatchOf(id);
  return <span className="theme-swatch" aria-hidden="true" style={{ background: s.bg }}><i style={{ background: s.surface }} /><i style={{ background: s.accent }} /><i style={{ background: s.fg }} /></span>;
}

/** «Tema da interface»: temas embutidos, os importados de arquivos, Sistema e Personalizado, mais importar/remover. */
export function ThemePicker() {
  const { settings, update } = useSettings();
  const confirm = useConfirm();
  const picker = usePicker();
  const rev = useSyncExternalStore(subscribeThemes, themesRevision);
  void rev; // relê a lista quando a pasta de temas muda
  const listing = lastThemeListing();
  const [note, setNote] = useState<{ ok: string | null; warnings: string[]; error: string | null } | null>(null);

  const cards: Card[] = [
    { id: "system", label: "Sistema" },
    ...BUILTIN_THEMES.map((t) => ({ id: t.id, label: t.label })),
    ...externalThemes().map((t) => ({ id: t.id, label: t.label, external: true })),
    { id: CUSTOM_ID, label: "Personalizado" },
  ];

  const pick = (id: string) => {
    if (id === CUSTOM_ID) update({ theme: id, custom_theme: settings.custom_theme ?? DEFAULT_CUSTOM });
    else update({ theme: id });
  };

  const custom: CustomTheme = settings.custom_theme ?? DEFAULT_CUSTOM;
  const setCustom = (patch: Partial<CustomTheme>) => update({ theme: CUSTOM_ID, custom_theme: { ...custom, ...patch } });
  const adjusted = settings.theme === CUSTOM_ID ? themeVars(CUSTOM_ID)?.adjusted ?? [] : [];

  const importTheme = async () => {
    setNote(null);
    try {
      const picked = await picker.openFile({ title: "Importar tema", filters: [{ name: "Temas", extensions: ["json", "yaml", "yml", "itermcolors"] }, { name: "Todos os arquivos", extensions: [] }], purpose: "temas" });
      if (!picked) return;
      const r = await api.themesImport(picked);
      await reloadExternalThemes();
      const names = r.imported.map((e) => e.theme.name).join(", ");
      setNote({ ok: `Importado: ${names || "nenhum tema"}. Escolha-o na lista para usar.`, warnings: r.warnings, error: null });
    } catch (raw) {
      const e = asCmdError(raw);
      setNote({ ok: null, warnings: [], error: e.kind === "message" ? e.message : "Não foi possível importar o tema" });
    }
  };

  const remove = async (id: string, name: string) => {
    const ok = (await confirm({
      tone: "danger", title: "Remover o tema?",
      message: <>O arquivo do tema <b>{name}</b> será apagado da pasta de temas. Isso não pode ser desfeito.</>,
      confirmLabel: "Remover",
    })).ok;
    if (!ok) return;
    try {
      await api.themesRemove(id);
      if (settings.theme === id) update({ theme: "dark" });
      if (settings.terminal_scheme === id) update({ terminal_scheme: "auto" });
      await reloadExternalThemes();
      setNote({ ok: `Removido: ${name}.`, warnings: [], error: null });
    } catch (raw) {
      const e = asCmdError(raw);
      setNote({ ok: null, warnings: [], error: e.kind === "message" ? e.message : "Não foi possível remover" });
    }
  };

  return (
    <>
      <div className="theme-grid" role="radiogroup" aria-label="Tema da interface">
        {cards.map((c) => (
          <button
            key={c.id} type="button" role="radio" aria-checked={settings.theme === c.id} aria-label={c.label}
            className={"theme-card" + (settings.theme === c.id ? " on" : "")} onClick={() => pick(c.id)} title={c.label}
          >
            <Swatch id={c.id} />
            <span className="theme-name">{c.label}</span>
            {c.external && <small className="theme-tag">externo</small>}
          </button>
        ))}
      </div>

      {settings.theme === CUSTOM_ID && (
        <div className="theme-custom" role="group" aria-label="Tema personalizado">
          <label>Tipo
            <select aria-label="Tipo do tema personalizado" value={custom.kind} onChange={(e) => setCustom({ kind: e.target.value === "light" ? "light" : "dark" })}>
              <option value="dark">Escuro</option>
              <option value="light">Claro</option>
            </select>
          </label>
          {([["bg", "Cor de fundo"], ["fg", "Cor do texto"], ["accent", "Cor de destaque"]] as const).map(([k, label]) => (
            <label key={k}>{label}
              <input type="color" aria-label={label} value={custom[k]} onChange={(e) => { const c = normalizeHex(e.target.value); if (c) setCustom({ [k]: c }); }} />
            </label>
          ))}
          <button type="button" onClick={() => update({ custom_theme: DEFAULT_CUSTOM })}>Restaurar</button>
          {adjusted.length > 0 && (
            <p className="hint" role="status">Ajustamos {adjusted.map((a) => ADJUSTED_LABEL[a] ?? a).join(", ")} para o aplicativo continuar legível.</p>
          )}
        </div>
      )}

      <div className="theme-import">
        <div className="log-actions">
          <button type="button" onClick={() => void importTheme()}>Importar tema…</button>
          <button type="button" onClick={() => void api.themesOpenFolder().catch(() => undefined)}>Abrir pasta de temas</button>
        </div>
        <p className="hint">
          Aceita o formato do SSH Remote (<code>.json</code>), esquemas do <b>Windows Terminal</b> (<code>.json</code>), <b>Base16</b> (<code>.yaml</code>) e <b>iTerm2</b> (<code>.itermcolors</code>).
          Um tema é só um arquivo de <b>cores</b>: nada nele é executado. {listing.dir && <>Pasta: <code>{listing.dir}</code>.</>}
        </p>
        {note?.error && <p className="error" role="alert">{note.error}</p>}
        {note?.ok && <p className="hint" role="status">{note.ok}</p>}
        {note?.warnings.map((w) => <p className="hint" role="status" key={w}>{w}</p>)}
        {externalThemes().length > 0 && (
          <ul className="theme-list" aria-label="Temas importados">
            {externalThemes().map((t) => (
              <li key={t.id}>
                <span>{t.label}</span>
                <button type="button" aria-label={`Remover tema ${t.label}`} onClick={() => void remove(t.id, t.label)}>Remover</button>
              </li>
            ))}
          </ul>
        )}
        {listing.errors.length > 0 && (
          <div role="alert">
            <p className="error">Arquivos da pasta de temas que não puderam ser lidos:</p>
            <ul className="theme-list">{listing.errors.map((e) => <li key={e.file}><span><b>{e.file}</b>: {e.message}</span></li>)}</ul>
          </div>
        )}
      </div>
    </>
  );
}
