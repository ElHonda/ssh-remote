/** Auxiliares puros do painel de arquivos (SFTP): caminhos remotos (sempre com `/`) e formatação. */

export type EntryKind = "dir" | "file" | "other";

/** Item de uma pasta remota (espelha `Entry` do backend). */
export interface SftpEntry {
  name: string;
  path: string;
  kind: EntryKind;
  symlink: boolean;
  size: number;
  /** Segundos desde 1970. */
  modified: number | null;
  mode: number | null;
}

/** Pasta pai ("/" é a própria pasta pai da raiz). */
export function parentPath(path: string): string {
  const p = path.replace(/\/+$/, "");
  const i = p.lastIndexOf("/");
  return i <= 0 ? "/" : p.slice(0, i);
}

export function joinPath(dir: string, name: string): string {
  return dir.endsWith("/") ? `${dir}${name}` : `${dir}/${name}`;
}

/** Trilha de navegação: cada trecho do caminho com o caminho completo até ele. */
export function crumbs(path: string): { name: string; path: string }[] {
  const out = [{ name: "/", path: "/" }];
  let acc = "";
  for (const part of path.split("/").filter(Boolean)) {
    acc += `/${part}`;
    out.push({ name: part, path: acc });
  }
  return out;
}

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** 0 → "0 B", 1536 → "1,5 KB". */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < UNITS.length - 1) { n /= 1024; u++; }
  const text = u === 0 || n >= 100 ? String(Math.round(n)) : n.toFixed(1).replace(".", ",").replace(/,0$/, "");
  return `${text} ${UNITS[u]}`;
}

/** 0o755 → "rwxr-xr-x"; null → "". */
export function formatMode(mode: number | null): string {
  if (mode === null) return "";
  const bits = "rwxrwxrwx";
  let out = "";
  for (let i = 0; i < 9; i++) out += mode & (1 << (8 - i)) ? bits[i] : "-";
  return out;
}

/** "12/03/2026 14:05" (hora local); "" sem data. */
export function formatTime(seconds: number | null): string {
  if (seconds === null) return "";
  const d = new Date(seconds * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** O nome serve para criar/renomear (um só componente, sem `/`)? Devolve o motivo se não. */
export function nameProblem(name: string): string | null {
  const n = name.trim();
  if (n === "") return "Informe um nome.";
  if (n === "." || n === "..") return "Nome inválido.";
  if (n.includes("/") || n.includes("\0")) return "O nome não pode conter «/».";
  return null;
}

/** O erro do backend diz que o destino já existe (é o único caso em que se oferece substituir). */
export const isExistsError = (message: string): boolean => message.startsWith("já existe");

/** Nome do arquivo de um caminho local (Windows ou Linux). */
export function baseName(path: string): string {
  const p = path.replace(/[\\/]+$/, "");
  return p.slice(Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\")) + 1);
}

/** «644», «0755» ou «2755» → número (só dígitos octais de 3 a 4 casas); null se não serve. */
export function parseOctal(text: string): number | null {
  const t = text.trim();
  if (!/^[0-7]{3,4}$/.test(t)) return null;
  return parseInt(t, 8);
}

/** 0o644 → «644» (com a quarta casa só quando há bits especiais). */
export function formatOctal(mode: number): string {
  const m = mode & 0o7777;
  return (m > 0o777 ? m.toString(8).padStart(4, "0") : m.toString(8).padStart(3, "0"));
}

/** Liga/desliga um bit (ex.: `0o100` = executar do dono). */
export const toggleBit = (mode: number, bit: number): number => mode ^ bit;
