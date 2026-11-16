import type { MergeSummary, SyncSummary } from "../types";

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

/** Linhas do resultado de uma sincronização (o que mudou aqui, o que foi enviado e o que exigiu decisão). */
export function syncLines(s: SyncSummary): string[] {
  const lines: string[] = [];
  if (s.added_here) lines.push(`${plural(s.added_here, "item novo veio", "itens novos vieram")} de outra máquina`);
  if (s.updated_here) lines.push(`${plural(s.updated_here, "item atualizado", "itens atualizados")} aqui`);
  if (s.removed_here) lines.push(`${plural(s.removed_here, "item removido", "itens removidos")} aqui (apagado em outra máquina)`);
  if (s.pushed) lines.push(`${plural(s.pushed, "item enviado", "itens enviados")} para a pasta compartilhada`);
  if (!lines.length) lines.push("Tudo já estava igual");
  if (s.scripts_from_remote) {
    lines.push(`Atenção: ${plural(s.scripts_from_remote, "script de inicialização veio", "scripts de inicialização vieram")} de outra máquina e será digitado nos servidores ao conectar; confira-${s.scripts_from_remote === 1 ? "o" : "os"} na conexão.`);
  }
  return lines;
}
