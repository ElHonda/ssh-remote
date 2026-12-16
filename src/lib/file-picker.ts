import { pathOps } from "./file-paths";
import { nameProblem, type SftpEntry } from "./sftp";

/** O que o seletor pede: um arquivo, vários, uma pasta ou o nome de um arquivo a gravar. */
export type PickKind = "file" | "files" | "dir" | "save";

export interface PickFilter {
  name: string;
  /** Extensões sem ponto (`["json", "xml"]`); vazio = todos. */
  extensions: string[];
}

export interface PickOptions {
  title: string;
  /** Onde começar: uma pasta, um arquivo (começa na pasta dele) ou `~/…` (a pasta pessoal). Sem isso, a última pasta usada para o mesmo `purpose`. */
  defaultPath?: string;
  /** Filtros de tipo de arquivo (só `file`, `files` e `save`); o primeiro vale de início. */
  filters?: PickFilter[];
  /** Nome sugerido ao gravar. */
  defaultName?: string;
  /** Agrupa a «última pasta usada» (ex.: `chave`, `exportar`, `logs`). */
  purpose?: string;
}

/** O arquivo passa no filtro? Pastas sempre passam (para poder navegar). */
export function matchesFilter(entry: Pick<SftpEntry, "name" | "kind">, filter: PickFilter | null | undefined): boolean {
  if (entry.kind === "dir" || !filter || filter.extensions.length === 0) return true;
  const dot = entry.name.lastIndexOf(".");
  if (dot <= 0) return false; // sem extensão (ou só «.arquivo»): não casa com uma lista de extensões
  const ext = entry.name.slice(dot + 1).toLowerCase();
  return filter.extensions.some((e) => e.toLowerCase() === ext);
}

/** Nome de arquivo, com a extensão do filtro ativo se o usuário não digitou nenhuma. */
export function withDefaultExtension(name: string, filter: PickFilter | null | undefined): string {
  const t = name.trim();
  if (!filter || filter.extensions.length === 0 || /\.[^./\\]+$/.test(t)) return t;
  return `${t}.${filter.extensions[0]}`;
}

/** Motivo de o nome digitado ao gravar não servir (ou null). */
export function saveNameProblem(name: string): string | null {
  const p = nameProblem(name);
  if (p) return p;
  if (/[\\:*?"<>|]/.test(name)) return "O nome não pode conter \\ : * ? \" < > |.";
  return null;
}

/** Caminho completo de `name` dentro de `dir` (barras do sistema de `dir`). */
export const joinLocal = (dir: string, name: string): string => pathOps("local").join(dir, name);

/** `~`, `~/x` e `~\\x` viram o caminho dentro da pasta pessoal `home`. */
export function expandHome(path: string, home: string): string {
  if (path === "~") return home;
  if (!path.startsWith("~/") && !path.startsWith("~\\")) return path;
  return path.slice(2).split(/[\\/]+/).filter(Boolean).reduce((acc, part) => joinLocal(acc, part), home);
}

/** O resumo mostrado no rodapé: o que será escolhido. */
export function selectionSummary(kind: PickKind, selected: readonly string[], cwd: string): string {
  if (kind === "dir") return selected.length === 1 ? selected[0] : cwd || "Unidades";
  if (kind === "save") return "";
  if (selected.length === 0) return "Nenhum arquivo selecionado";
  return selected.length === 1 ? selected[0] : `${selected.length} arquivos selecionados`;
}

const KEY = (purpose: string) => `sshr.picker.${purpose}`;

/** Última pasta usada para este propósito (ou null). */
export function readLastDir(purpose: string | undefined): string | null {
  if (!purpose) return null;
  try { return localStorage.getItem(KEY(purpose)); } catch { return null; }
}

export function rememberDir(purpose: string | undefined, dir: string): void {
  if (!purpose || !dir) return;
  try { localStorage.setItem(KEY(purpose), dir); } catch { /* sem armazenamento: só perde a lembrança */ }
}
