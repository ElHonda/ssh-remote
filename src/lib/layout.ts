/** Leitura defensiva do layout salvo pelo dockview (`toJSON()`): nunca confiar no formato do disco. */

export interface SavedPanel {
  id: string;
  connId: string;
  title: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Painéis de terminal do layout; null se o valor não tem o formato esperado. */
export function parseLayout(raw: unknown): SavedPanel[] | null {
  if (!isObj(raw) || !isObj(raw.panels)) return null;
  const out: SavedPanel[] = [];
  for (const [id, p] of Object.entries(raw.panels)) {
    if (!isObj(p) || p.contentComponent !== "terminal") continue;
    const params = p.params;
    if (!isObj(params) || typeof params.connId !== "string" || params.connId === "") continue;
    out.push({ id, connId: params.connId, title: typeof p.title === "string" ? p.title : params.connId });
  }
  return out;
}

/** Quantas sessões o layout reabriria (0 se inválido). */
export const sessionCount = (raw: unknown): number => parseLayout(raw)?.length ?? 0;

/** Painéis cuja conexão não existe mais (para fechar depois de restaurar). */
export function orphanPanels(raw: unknown, validConnIds: ReadonlySet<string>): SavedPanel[] {
  return (parseLayout(raw) ?? []).filter((p) => !validConnIds.has(p.connId));
}

/** Quantas vezes cada conexão aparece (para avisar de sessões duplicadas ao reabrir). */
export function connectionUsage(raw: unknown): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of parseLayout(raw) ?? []) m.set(p.connId, (m.get(p.connId) ?? 0) + 1);
  return m;
}

/**
 * Layout para gravar: sem as janelas separadas (pop-outs). Uma janela filha não sobrevive a reiniciar
 * o app, então os painéis dela não são guardados (as sessões também não voltariam conectadas). Remove
 * os grupos em `popoutGroups` e os painéis que só existiam neles, para o layout restaurado ficar coerente.
 */
export function withoutPopouts<T>(layout: T): T {
  if (!isObj(layout) || !Array.isArray(layout.popoutGroups) || layout.popoutGroups.length === 0) return layout;
  const gone = new Set<string>();
  for (const g of layout.popoutGroups) {
    const views = isObj(g) && isObj(g.data) && Array.isArray(g.data.views) ? g.data.views : [];
    for (const v of views) if (typeof v === "string") gone.add(v);
  }
  const panels = isObj(layout.panels) ? Object.fromEntries(Object.entries(layout.panels).filter(([id]) => !gone.has(id))) : layout.panels;
  const { popoutGroups: _dropped, ...rest } = layout;
  return { ...rest, panels } as T;
}
