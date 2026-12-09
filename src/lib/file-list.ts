import type { SftpEntry } from "./sftp";

/** Colunas pelas quais a lista de arquivos pode ser ordenada. */
export type SortKey = "name" | "size" | "modified" | "mode";
export interface SortState { key: SortKey; dir: "asc" | "desc" }

export const DEFAULT_SORT: SortState = { key: "name", dir: "asc" };

const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

const isDir = (e: SftpEntry) => e.kind === "dir";

/**
 * Ordena para exibir: **pastas sempre primeiro** (como nos gerenciadores de arquivos) e, dentro de cada grupo,
 * pela coluna escolhida. Nome ignora maiúsculas/acentos e entende números («arq2» antes de «arq10»).
 * Itens sem tamanho/data/permissão ficam no fim; o nome desempata.
 */
export function sortEntries(entries: readonly SftpEntry[], sort: SortState): SftpEntry[] {
  const sign = sort.dir === "asc" ? 1 : -1;
  const value = (e: SftpEntry): number | null => {
    switch (sort.key) {
      case "size": return e.kind === "file" ? e.size : null;
      case "modified": return e.modified;
      case "mode": return e.mode;
      default: return null;
    }
  };
  return [...entries].sort((a, b) => {
    if (isDir(a) !== isDir(b)) return isDir(a) ? -1 : 1;
    if (sort.key === "name") return sign * collator.compare(a.name, b.name);
    const [x, y] = [value(a), value(b)];
    if (x === null && y === null) return collator.compare(a.name, b.name);
    if (x === null) return 1; // sem valor: sempre no fim, qualquer que seja a direção
    if (y === null) return -1;
    return x === y ? collator.compare(a.name, b.name) : sign * (x < y ? -1 : 1);
  });
}

/** Clicar na coluna já ordenada inverte a direção; numa coluna nova começa em ordem crescente. */
export function nextSort(cur: SortState, key: SortKey): SortState {
  return cur.key === key ? { key, dir: cur.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" };
}

/** Lê a ordenação guardada (qualquer coisa inválida volta ao padrão). */
export function parseSort(raw: string | null): SortState {
  try {
    const o = JSON.parse(raw ?? "") as Partial<SortState>;
    if ((o.key === "name" || o.key === "size" || o.key === "modified" || o.key === "mode") && (o.dir === "asc" || o.dir === "desc")) return { key: o.key, dir: o.dir };
  } catch { /* guardado em outra versão ou corrompido */ }
  return DEFAULT_SORT;
}

/**
 * Busca por digitação (como no Explorer): `typed` é o que foi digitado em sequência. Devolve o índice do
 * primeiro nome que começa com o texto (sem diferenciar maiúsculas/acentos), partindo do item atual.
 * Apertar a mesma letra de novo (ex.: «aaa») passa para o próximo que começa com ela.
 */
export function typeAheadIndex(names: readonly string[], typed: string, current: number): number {
  if (typed === "" || names.length === 0) return -1;
  const starts = (n: string, t: string) => collator.compare(n.slice(0, t.length), t) === 0;
  const same = [...typed].every((c) => c.toLowerCase() === typed[0].toLowerCase());
  const [needle, from] = same && typed.length > 1 ? [typed[0], current + 1] : [typed, same ? current + 1 : Math.max(current, 0)];
  for (let k = 0; k < names.length; k++) {
    const i = (from + k) % names.length;
    if (starts(names[i], needle)) return i;
  }
  return -1;
}

/** Tecla que conta como digitação para a busca (sem Ctrl/Alt/Meta; o espaço só depois da primeira letra). */
export function isTypeAheadKey(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey">, buffer: string): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1) return false;
  return e.key !== " " || buffer !== "";
}
