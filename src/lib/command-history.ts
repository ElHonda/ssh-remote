import { looksSensitive } from "./secrets";

export interface HistoryEntry {
  /** O comando, como foi digitado. */
  c: string;
  /** Quantas vezes foi usado. */
  n: number;
  /** Quando foi usado pela última vez (ms desde 1970). */
  t: number;
}

/** Escopo do histórico: o id da conexão (padrão) ou "global". */
export type HistoryData = Record<string, HistoryEntry[]>;

export const MAX_PER_SCOPE = 1000;
export const MAX_COMMAND_LENGTH = 2000;
export const MAX_SCOPES = 500;

/** Por que um comando não entra no histórico (null = entra). */
export function rejectReason(command: string): string | null {
  if (command.trim() === "") return "vazio";
  if (command.startsWith(" ")) return "começa com espaço";
  if (/[\r\n]/.test(command)) return "várias linhas";
  if ([...command].length > MAX_COMMAND_LENGTH) return "longo demais";
  if (looksSensitive(command)) return "parece conter um segredo";
  return null;
}

/**
 * Histórico de comandos digitados no app, por escopo. Só local. A busca é por **prefixo**, do mais
 * recente ao mais antigo, sem repetir comandos.
 */
export class CommandHistory {
  private data = new Map<string, Map<string, HistoryEntry>>();
  private listeners = new Set<() => void>();

  constructor(private readonly maxPerScope = MAX_PER_SCOPE) {}

  /** Avisa a cada mudança (o salvamento no disco assina aqui). */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed() {
    for (const l of this.listeners) l();
  }

  /** Registra um comando. Devolve false se foi recusado (segredo, espaço no início, vazio…). */
  add(scope: string, command: string, now: number = Date.now()): boolean {
    const text = command.replace(/\s+$/, "");
    if (rejectReason(text) !== null) return false;
    let bucket = this.data.get(scope);
    if (!bucket) {
      if (this.data.size >= MAX_SCOPES) return false;
      bucket = new Map();
      this.data.set(scope, bucket);
    }
    const cur = bucket.get(text);
    if (cur) {
      cur.n += 1;
      cur.t = now;
    } else {
      bucket.set(text, { c: text, n: 1, t: now });
      if (bucket.size > this.maxPerScope) {
        // Sai o menos recente.
        let oldest: HistoryEntry | undefined;
        for (const e of bucket.values()) if (!oldest || e.t < oldest.t) oldest = e;
        if (oldest) bucket.delete(oldest.c);
      }
    }
    this.changed();
    return true;
  }

  /** Comandos que começam com `prefix` e são mais longos que ele, do mais recente ao mais antigo. */
  matches(scope: string, prefix: string, limit = 20, allowEmpty = false): string[] {
    if (prefix === "" && !allowEmpty) return [];
    const bucket = this.data.get(scope);
    if (!bucket) return [];
    return [...bucket.values()]
      .filter((e) => e.c.startsWith(prefix) && e.c.length > prefix.length)
      .sort((a, b) => b.t - a.t || b.n - a.n || a.c.localeCompare(b.c))
      .slice(0, limit)
      .map((e) => e.c);
  }

  /**
   * Como `matches`, mas somando **todas as conexões** (modo "global"). O mesmo comando em várias
   * conexões conta uma vez, com o uso mais recente. Gravar continua sendo por conexão: trocar o
   * modo nunca perde nada.
   */
  matchesAll(prefix: string, limit = 20, allowEmpty = false): string[] {
    if (prefix === "" && !allowEmpty) return [];
    const best = new Map<string, HistoryEntry>();
    for (const bucket of this.data.values()) {
      for (const e of bucket.values()) {
        if (!e.c.startsWith(prefix) || e.c.length <= prefix.length) continue;
        const cur = best.get(e.c);
        best.set(e.c, cur ? { c: e.c, n: cur.n + e.n, t: Math.max(cur.t, e.t) } : e);
      }
    }
    return [...best.values()]
      .sort((a, b) => b.t - a.t || b.n - a.n || a.c.localeCompare(b.c))
      .slice(0, limit)
      .map((e) => e.c);
  }

  size(scope?: string): number {
    if (scope !== undefined) return this.data.get(scope)?.size ?? 0;
    let n = 0;
    for (const b of this.data.values()) n += b.size;
    return n;
  }

  /** Apaga um escopo ou tudo. */
  clear(scope?: string): void {
    const had = this.size(scope) > 0;
    if (scope === undefined) this.data.clear();
    else this.data.delete(scope);
    if (had) this.changed();
  }

  toData(): HistoryData {
    const out: HistoryData = {};
    for (const [scope, bucket] of this.data) out[scope] = [...bucket.values()].sort((a, b) => b.t - a.t);
    return out;
  }

  /**
   * Carrega o que veio do disco, sem confiar no formato: descarta o que for inválido, recusa o que não
   * passaria hoje (segredos que escaparam de uma versão antiga) e respeita os limites. Substitui o conteúdo.
   */
  load(raw: unknown): void {
    this.data.clear();
    this.merge(raw);
  }

  /** Como `load`, mas **soma** ao que já existe (ex.: ao ligar "salvar" depois de usar só em memória). */
  merge(raw: unknown): void {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return;
    for (const [scope, list] of Object.entries(raw as Record<string, unknown>).slice(0, MAX_SCOPES)) {
      if (!Array.isArray(list)) continue;
      const bucket = new Map<string, HistoryEntry>();
      for (const e of list) {
        if (typeof e !== "object" || e === null) continue;
        const { c, n, t } = e as Partial<HistoryEntry>;
        if (typeof c !== "string" || rejectReason(c) !== null) continue;
        const entry = { c, n: Number.isFinite(n) && (n as number) >= 1 ? Math.floor(n as number) : 1, t: Number.isFinite(t) ? (t as number) : 0 };
        const prev = bucket.get(c);
        if (!prev || entry.t > prev.t) bucket.set(c, entry);
      }
      const mine = this.data.get(scope);
      if (mine) for (const e of mine.values()) {
        const prev = bucket.get(e.c);
        bucket.set(e.c, prev ? { c: e.c, n: Math.max(prev.n, e.n), t: Math.max(prev.t, e.t) } : e);
      }
      const kept = [...bucket.values()].sort((a, b) => b.t - a.t).slice(0, this.maxPerScope);
      if (kept.length) this.data.set(scope, new Map(kept.map((e) => [e.c, e])));
    }
  }
}
