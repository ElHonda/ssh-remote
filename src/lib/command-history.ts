import { looksSensitive } from "./secrets";

export interface HistoryEntry {
  /** O comando, como foi digitado. */
  c: string;
  /** Quantas vezes foi usado. */
  n: number;
  /** Quando foi usado pela última vez (ms desde 1970). */
  t: number;
  /** Fixado: nunca sai pelo limite e aparece primeiro nas sugestões. */
  p?: boolean;
}

/** Uma linha da tela de gestão: o comando e a conexão (escopo) onde ele foi lembrado. */
export interface HistoryRow extends HistoryEntry {
  scope: string;
}

/** Como ordenar as sugestões: o mais recente primeiro ou o mais usado primeiro (fixados vêm antes em ambos). */
export type CommandSort = "recent" | "frequent";

/** Mais fixados primeiro; depois pelo critério escolhido, o outro como desempate e a ordem alfabética. */
export const byRelevance = (a: HistoryEntry, b: HistoryEntry, sort: CommandSort = "recent") =>
  Number(!!b.p) - Number(!!a.p)
  || (sort === "frequent" ? b.n - a.n || b.t - a.t : b.t - a.t || b.n - a.n)
  || a.c.localeCompare(b.c);

/** Um comando com o uso somado de todas as conexões onde ele foi lembrado. */
export interface GroupedCommand extends HistoryEntry {
  /** Conexões (escopos) onde ele existe. */
  scopes: string[];
}

/** Explica em português por que um comando não pode ser guardado (a partir de `rejectReason`). */
export function rejectMessage(reason: string): string {
  switch (reason) {
    case "vazio": return "Digite um comando.";
    case "começa com espaço": return "Comandos que começam com espaço não são lembrados (como no shell).";
    case "várias linhas": return "Use um comando de uma linha (para várias linhas, crie um snippet).";
    case "longo demais": return `O comando é longo demais (máximo ${MAX_COMMAND_LENGTH} caracteres).`;
    case "parece conter um segredo": return "Parece conter uma senha ou chave; por segurança não é guardado.";
    default: return "Este comando não pode ser guardado.";
  }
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
        // Sai o menos recente que não esteja fixado (os fixados só saem se não houver mais nada).
        let oldest: HistoryEntry | undefined;
        for (const e of bucket.values()) if (!e.p && (!oldest || e.t < oldest.t)) oldest = e;
        if (!oldest) for (const e of bucket.values()) if (!oldest || e.t < oldest.t) oldest = e;
        if (oldest) bucket.delete(oldest.c);
      }
    }
    this.changed();
    return true;
  }

  /** Comandos que começam com `prefix` e são mais longos que ele, do mais recente ao mais antigo. */
  matches(scope: string, prefix: string, limit = 20, allowEmpty = false, sort: CommandSort = "recent"): string[] {
    if (prefix === "" && !allowEmpty) return [];
    const bucket = this.data.get(scope);
    if (!bucket) return [];
    return [...bucket.values()]
      .filter((e) => e.c.startsWith(prefix) && e.c.length > prefix.length)
      .sort((a, b) => byRelevance(a, b, sort))
      .slice(0, limit)
      .map((e) => e.c);
  }

  /**
   * Como `matches`, mas somando **todas as conexões** (modo "global"). O mesmo comando em várias
   * conexões conta uma vez, com o uso mais recente. Gravar continua sendo por conexão: trocar o
   * modo nunca perde nada.
   */
  matchesAll(prefix: string, limit = 20, allowEmpty = false, sort: CommandSort = "recent"): string[] {
    return this.grouped(prefix, limit, allowEmpty, sort).map((g) => g.c);
  }

  /**
   * Comandos que continuam `prefix`, **agrupados pelo texto** e somando o uso de todas as conexões (o mesmo
   * comando em várias conexões aparece uma vez, com o uso mais recente e o total de usos).
   */
  grouped(prefix: string, limit = 30, allowEmpty = false, sort: CommandSort = "recent"): GroupedCommand[] {
    if (prefix === "" && !allowEmpty) return [];
    const best = new Map<string, GroupedCommand>();
    for (const [scope, bucket] of this.data) {
      for (const e of bucket.values()) {
        if (!e.c.startsWith(prefix) || e.c.length <= prefix.length) continue;
        const cur = best.get(e.c);
        if (!cur) best.set(e.c, { c: e.c, n: e.n, t: e.t, ...(e.p ? { p: true } : {}), scopes: [scope] });
        else {
          cur.n += e.n;
          cur.t = Math.max(cur.t, e.t);
          if (e.p) cur.p = true;
          cur.scopes.push(scope);
        }
      }
    }
    return [...best.values()].sort((a, b) => byRelevance(a, b, sort)).slice(0, limit);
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
    for (const [scope, bucket] of this.data) out[scope] = [...bucket.values()].sort((a, b) => b.t - a.t).map((e) => (e.p ? e : { c: e.c, n: e.n, t: e.t }));
    return out;
  }

  // ---- gestão (tela «Comandos lembrados») ----

  /** Os escopos (conexões) que têm comandos lembrados. */
  scopes(): string[] {
    return [...this.data.keys()];
  }

  /** Linhas para a tela de gestão: de uma conexão (`scope`) ou de todas, com busca por trecho (sem diferenciar maiúsculas). */
  rows(scope: string | null, query = ""): HistoryRow[] {
    const q = query.trim().toLowerCase();
    const out: HistoryRow[] = [];
    for (const [s, bucket] of this.data) {
      if (scope !== null && s !== scope) continue;
      for (const e of bucket.values()) if (q === "" || e.c.toLowerCase().includes(q)) out.push({ ...e, scope: s });
    }
    return out.sort((a, b) => byRelevance(a, b) || a.scope.localeCompare(b.scope));
  }

  /** Remove um comando de uma conexão. */
  remove(scope: string, command: string): boolean {
    const bucket = this.data.get(scope);
    if (!bucket?.delete(command)) return false;
    if (bucket.size === 0) this.data.delete(scope);
    this.changed();
    return true;
  }

  /** Remove vários de uma vez (um só aviso de mudança). Devolve quantos saíram. */
  removeMany(items: { scope: string; c: string }[]): number {
    let n = 0;
    for (const { scope, c } of items) {
      const bucket = this.data.get(scope);
      if (bucket?.delete(c)) {
        n++;
        if (bucket.size === 0) this.data.delete(scope);
      }
    }
    if (n) this.changed();
    return n;
  }

  /** Fixa ou solta um comando. */
  setPinned(scope: string, command: string, pinned: boolean): boolean {
    const e = this.data.get(scope)?.get(command);
    if (!e || !!e.p === pinned) return false;
    if (pinned) e.p = true;
    else delete e.p;
    this.changed();
    return true;
  }

  /** Acrescenta um comando escrito pelo usuário (passa pelo mesmo filtro de segredos). Devolve o motivo da recusa ou null. */
  addManual(scope: string, command: string, pinned = true, now: number = Date.now()): string | null {
    const text = command.replace(/\s+$/, "");
    const reason = rejectReason(text);
    if (reason !== null) return rejectMessage(reason);
    if (!this.add(scope, text, now)) return "Não foi possível guardar o comando (limite de conexões atingido).";
    if (pinned) this.setPinned(scope, text, true);
    return null;
  }

  /** Troca o texto de um comando (somando o uso se o novo já existir). Devolve o motivo da recusa ou null. */
  edit(scope: string, oldCommand: string, newCommand: string): string | null {
    const bucket = this.data.get(scope);
    const cur = bucket?.get(oldCommand);
    if (!bucket || !cur) return "O comando não existe mais.";
    const text = newCommand.replace(/\s+$/, "");
    if (text === oldCommand) return null;
    const reason = rejectReason(text);
    if (reason !== null) return rejectMessage(reason);
    bucket.delete(oldCommand);
    const other = bucket.get(text);
    bucket.set(text, other
      ? { c: text, n: other.n + cur.n, t: Math.max(other.t, cur.t), ...(other.p || cur.p ? { p: true } : {}) }
      : { ...cur, c: text });
    this.changed();
    return null;
  }

  /** Copia um comando para outra conexão (mantém uso, data e fixação; soma se já existir). */
  copyTo(fromScope: string, command: string, toScope: string): boolean {
    const e = this.data.get(fromScope)?.get(command);
    if (!e || fromScope === toScope) return false;
    let bucket = this.data.get(toScope);
    if (!bucket) {
      if (this.data.size >= MAX_SCOPES) return false;
      bucket = new Map();
      this.data.set(toScope, bucket);
    }
    const other = bucket.get(command);
    bucket.set(command, other
      ? { c: command, n: Math.max(other.n, e.n), t: Math.max(other.t, e.t), ...(other.p || e.p ? { p: true } : {}) }
      : { ...e });
    this.changed();
    return true;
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
        const { c, n, t, p } = e as Partial<HistoryEntry>;
        if (typeof c !== "string" || rejectReason(c) !== null) continue;
        const entry: HistoryEntry = { c, n: Number.isFinite(n) && (n as number) >= 1 ? Math.floor(n as number) : 1, t: Number.isFinite(t) ? (t as number) : 0, ...(p === true ? { p: true } : {}) };
        const prev = bucket.get(c);
        if (!prev || entry.t > prev.t) bucket.set(c, entry);
      }
      const mine = this.data.get(scope);
      if (mine) for (const e of mine.values()) {
        const prev = bucket.get(e.c);
        bucket.set(e.c, prev ? { c: e.c, n: Math.max(prev.n, e.n), t: Math.max(prev.t, e.t), ...(prev.p || e.p ? { p: true } : {}) } : e);
      }
      const kept = [...bucket.values()].sort(byRelevance).slice(0, this.maxPerScope);
      if (kept.length) this.data.set(scope, new Map(kept.map((e) => [e.c, e])));
    }
  }
}
