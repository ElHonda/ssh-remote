import type { Snippet } from "../types";

export const MAX_SNIPPETS = 500;
export const MAX_NAME = 80;
export const MAX_COMMAND = 10_000;

export const newSnippet = (): Snippet => ({ id: crypto.randomUUID(), name: "", command: "", run: true });

/** Erro de preenchimento (em português) ou null se o snippet pode ser salvo. */
export function validateSnippet(s: Pick<Snippet, "name" | "command">): string | null {
  if (!s.name.trim()) return "Dê um nome ao snippet";
  if ([...s.name.trim()].length > MAX_NAME) return `O nome passa de ${MAX_NAME} caracteres`;
  if (!s.command.trim()) return "Escreva o comando";
  if ([...s.command].length > MAX_COMMAND) return `O comando passa de ${MAX_COMMAND} caracteres`;
  return null;
}

const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Filtra pela busca (sem diferenciar maiúsculas nem acentos) e ordena: nome que começa com o
 * termo, depois nome que contém, depois comando que contém. Dentro de cada grupo, a ordem original.
 * Busca vazia devolve tudo na ordem original.
 */
export function filterSnippets(list: readonly Snippet[], query: string): Snippet[] {
  const q = norm(query.trim());
  if (!q) return [...list];
  const rank = (s: Snippet): number => {
    const name = norm(s.name);
    if (name.startsWith(q)) return 0;
    if (name.includes(q)) return 1;
    if (norm(s.command).includes(q)) return 2;
    return 3;
  };
  return list
    .map((s, i) => ({ s, r: rank(s), i }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.s);
}

/** Primeira linha do comando para a prévia na lista, com reticências se houver mais. */
export function previewLine(command: string): string {
  const lines = command.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim() !== "");
  const first = (lines[0] ?? "").trim();
  return lines.length > 1 ? `${first} … (+${lines.length - 1})` : first;
}

/** Texto a enviar ao terminal: quebras de linha do Windows viram `\n` (o terminal as trata ao colar). */
export const payload = (s: Pick<Snippet, "command">): string => s.command.replace(/\r\n?/g, "\n");
