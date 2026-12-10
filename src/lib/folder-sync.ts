import type { SftpEntry } from "./sftp";

/** Por que um arquivo entra na sincronização. */
export type SyncReason = "novo" | "alterado" | "mais novo";

export interface SyncItem {
  /** Pasta (relativa à raiz, com `/`; "" = a própria raiz) e nome. */
  rel: string;
  name: string;
  size: number;
  reason: SyncReason;
}

export interface SyncPlan {
  /** Pastas que não existem no destino, do pai para o filho (relativas à raiz). */
  mkdirs: string[];
  items: SyncItem[];
  bytes: number;
  /** Arquivos olhados (para o resumo). */
  scanned: number;
  /** Itens que ficaram de fora e por quê (arquivo × pasta de mesmo nome, links…). */
  skipped: string[];
  /** Parou por passar do limite de arquivos. */
  truncated: boolean;
}

/** Uma ponta da comparação: sabe listar uma pasta e montar caminhos. */
export interface SyncSide {
  root: string;
  list: (dir: string) => Promise<SftpEntry[]>;
  join: (dir: string, name: string) => string;
}

/** Diferença de data que não conta (relógios e arredondamentos entre sistemas de arquivos). */
export const MTIME_SLACK_S = 2;

export const MAX_SYNC_FILES = 5000;

/**
 * Compara `src` com `dst` e diz o que copiar para o destino ficar com o que falta ou está desatualizado.
 * **Nunca apaga nada** no destino: arquivos que só existem lá ficam como estão. Links simbólicos e itens
 * especiais são ignorados.
 */
export async function planSync(src: SyncSide, dst: SyncSide, maxFiles = MAX_SYNC_FILES): Promise<SyncPlan> {
  const plan: SyncPlan = { mkdirs: [], items: [], bytes: 0, scanned: 0, skipped: [], truncated: false };

  const walk = async (rel: string, srcDir: string, dstDir: string | null): Promise<void> => {
    const s = await src.list(srcDir);
    const d = dstDir === null ? [] : await dst.list(dstDir);
    const byName = new Map(d.map((e) => [e.name, e]));
    for (const e of s) {
      if (plan.truncated) return;
      const here = rel === "" ? e.name : `${rel}/${e.name}`;
      if (e.symlink || (e.kind !== "dir" && e.kind !== "file")) { plan.skipped.push(`${here} (link ou item especial)`); continue; }
      const other = byName.get(e.name);
      if (e.kind === "dir") {
        if (other && other.kind !== "dir") { plan.skipped.push(`${here} (no destino é um arquivo)`); continue; }
        if (!other) plan.mkdirs.push(here);
        await walk(here, src.join(srcDir, e.name), other ? dst.join(dstDir as string, e.name) : null);
        continue;
      }
      plan.scanned++;
      if (plan.scanned > maxFiles) { plan.truncated = true; return; }
      let reason: SyncReason | null = null;
      if (!other) reason = "novo";
      else if (other.kind === "dir") { plan.skipped.push(`${here} (no destino é uma pasta)`); continue; }
      else if (other.size !== e.size) reason = "alterado";
      else if (e.modified !== null && other.modified !== null && e.modified > other.modified + MTIME_SLACK_S) reason = "mais novo";
      if (reason) {
        plan.items.push({ rel, name: e.name, size: e.size, reason });
        plan.bytes += e.size;
      }
    }
  };

  await walk("", src.root, dst.root);
  return plan;
}

/** Texto curto do resumo («3 novos, 1 alterado…»). */
export function summarizePlan(plan: SyncPlan): string {
  const count = (r: SyncReason) => plan.items.filter((i) => i.reason === r).length;
  const parts = [
    [count("novo"), "novo", "novos"], [count("alterado"), "alterado", "alterados"], [count("mais novo"), "mais novo", "mais novos"],
  ].filter(([n]) => (n as number) > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return parts.length ? parts.join(", ") : "nada a copiar";
}

/** Junta a raiz e um caminho relativo com `/` usando o `join` da origem (que sabe as barras dela). */
export function joinRel(join: (d: string, n: string) => string, root: string, rel: string): string {
  return rel === "" ? root : rel.split("/").reduce((dir, part) => join(dir, part), root);
}
