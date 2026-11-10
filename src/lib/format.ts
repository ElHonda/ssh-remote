import type { MergeSummary } from "../types";

export const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Linhas do resumo de uma importação, omitindo o que é zero. */
export function summaryLines(s: MergeSummary): string[] {
  const lines: string[] = [];
  if (s.added_connections) lines.push(`${plural(s.added_connections, "conexão nova", "conexões novas")}`);
  if (s.added_folders) lines.push(`${plural(s.added_folders, "pasta nova", "pastas novas")}`);
  if (s.updated_connections) lines.push(`${plural(s.updated_connections, "conexão atualizada", "conexões atualizadas")}`);
  if (s.updated_folders) lines.push(`${plural(s.updated_folders, "pasta atualizada", "pastas atualizadas")}`);
  if (s.unchanged) lines.push(`${plural(s.unchanged, "item já existia e ficou como está", "itens já existiam e ficaram como estão")}`);
  if (s.id_conflicts) lines.push(`${plural(s.id_conflicts, "item entra com id novo (conflito)", "itens entram com id novo (conflito)")}`);
  return lines;
}

/** Nada será alterado? */
export const isNoop = (s: MergeSummary): boolean =>
  s.added_connections + s.added_folders + s.updated_connections + s.updated_folders === 0;
