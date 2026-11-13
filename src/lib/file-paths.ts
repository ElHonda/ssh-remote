/**
 * Caminhos dos painéis de arquivos: de um servidor (sempre com `/`) ou deste computador (Windows com
 * `C:\` e `\`, ou Linux/macOS com `/`). Funções puras; o backend é quem toca nos arquivos.
 */
import { crumbs as remoteCrumbs, joinPath, parentPath } from "./sftp";

/** O caminho local é de Windows (letra de unidade ou barras invertidas)? */
export const isWindowsPath = (p: string): boolean => /^[A-Za-z]:/.test(p) || p.includes("\\");

export interface PathOps {
  parent(path: string): string;
  join(dir: string, name: string): string;
  crumbs(path: string): { name: string; path: string }[];
  /** Caminho de onde "Pasta acima" não leva a lugar nenhum. */
  isTop(path: string): boolean;
}

const remote: PathOps = {
  parent: parentPath,
  join: joinPath,
  crumbs: remoteCrumbs,
  isTop: (p) => p === "/",
};

/** Pasta pai de um caminho local; "" é a lista de unidades (só no Windows). */
export function localParent(path: string): string {
  if (path === "") return "";
  if (isWindowsPath(path)) {
    const p = path.replace(/[\\/]+$/, "");
    const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
    if (i < 0) return ""; // "C:" -> unidades
    const parent = p.slice(0, i);
    return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
  }
  return parentPath(path);
}

export function localJoin(dir: string, name: string): string {
  if (isWindowsPath(dir)) return dir.endsWith("\\") ? `${dir}${name}` : `${dir}\\${name}`;
  return joinPath(dir, name);
}

function localCrumbs(path: string): { name: string; path: string }[] {
  if (!isWindowsPath(path)) return remoteCrumbs(path || "/");
  const out = [{ name: "Unidades", path: "" }];
  const parts = path.split(/[\\/]+/).filter(Boolean);
  let acc = "";
  parts.forEach((part, i) => {
    acc = i === 0 ? `${part}\\` : acc.endsWith("\\") ? `${acc}${part}` : `${acc}\\${part}`;
    out.push({ name: i === 0 ? `${part}\\` : part, path: acc });
  });
  return out;
}

const local: PathOps = {
  parent: localParent,
  join: localJoin,
  crumbs: localCrumbs,
  isTop: (p) => p === "/" || p === "",
};

export const pathOps = (kind: "local" | "remote"): PathOps => (kind === "local" ? local : remote);
