import type { HistoryData } from "./command-history";
import type { Connection } from "../types";

export const COMMANDS_FORMAT = "ssh-remote-commands";

/** Conteúdo do arquivo exportado: os comandos de uma conexão (ou de todas) e os nomes, para casar na outra máquina. */
export function buildCommandsExport(data: HistoryData, connections: readonly Pick<Connection, "id" | "name">[], scope: string | null): string {
  const history: HistoryData = {};
  const names: Record<string, string> = {};
  for (const [id, list] of Object.entries(data)) {
    if (scope !== null && id !== scope) continue;
    const name = connections.find((c) => c.id === id)?.name;
    if (!name) continue; // comandos de conexões que não existem mais não vão
    history[id] = list;
    names[id] = name;
  }
  return JSON.stringify({ format: COMMANDS_FORMAT, version: 1, names, history }, null, 2);
}

export interface ParsedCommands { history: HistoryData; names: Record<string, string> }

export function parseCommandsExport(text: string): ParsedCommands | string {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return "Este arquivo não é uma exportação de comandos do SSH Remote."; }
  const o = raw as { format?: unknown; version?: unknown; names?: unknown; history?: unknown };
  if (typeof raw !== "object" || raw === null || o.format !== COMMANDS_FORMAT) return "Este arquivo não é uma exportação de comandos do SSH Remote.";
  if (o.version !== 1) return "Esta exportação é de uma versão que este aplicativo não entende.";
  if (typeof o.history !== "object" || o.history === null || Array.isArray(o.history)) return "O arquivo não tem comandos.";
  const names: Record<string, string> = {};
  if (typeof o.names === "object" && o.names !== null) {
    for (const [k, v] of Object.entries(o.names)) if (typeof v === "string") names[k] = v;
  }
  return { history: o.history as HistoryData, names };
}

/**
 * Leva cada conjunto de comandos para uma conexão daqui: pelo mesmo id (mesma instalação ou sincronizada) ou,
 * se não houver, pelo mesmo nome (quando único). O que não casa fica de fora e é contado.
 */
export function remapScopes(p: ParsedCommands, connections: readonly Pick<Connection, "id" | "name">[]): { history: HistoryData; skipped: string[] } {
  const history: HistoryData = {};
  const skipped: string[] = [];
  for (const [id, list] of Object.entries(p.history)) {
    let target = connections.find((c) => c.id === id)?.id;
    const name = p.names[id];
    if (!target && name) {
      const same = connections.filter((c) => c.name === name);
      if (same.length === 1) target = same[0].id;
    }
    if (!target) { skipped.push(name ?? id); continue; }
    history[target] = [...(history[target] ?? []), ...(Array.isArray(list) ? list : [])];
  }
  return { history, skipped };
}
