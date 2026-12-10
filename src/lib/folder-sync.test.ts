import { describe, expect, it } from "vitest";
import { planSync, summarizePlan, type SyncSide } from "./folder-sync";
import type { SftpEntry } from "./sftp";

type Node = { kind: "dir" | "file"; size?: number; modified?: number | null; symlink?: boolean };
/** Um sistema de arquivos em memória: caminho → nó. */
function side(files: Record<string, Node>, root = "/r"): SyncSide {
  return {
    root,
    join: (d, n) => `${d}/${n}`,
    list: async (dir) => {
      const prefix = dir + "/";
      return Object.entries(files)
        .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes("/"))
        .map(([p, n]): SftpEntry => ({ name: p.slice(prefix.length), path: p, kind: n.kind, symlink: !!n.symlink, size: n.size ?? 0, modified: n.modified === undefined ? 100 : n.modified, mode: 0o644 }));
    },
  };
}
const f = (size: number, modified = 100): Node => ({ kind: "file", size, modified });
const d: Node = { kind: "dir" };

describe("planejar a sincronização de pastas", () => {
  it("arquivo que falta no destino é novo; igual não entra", async () => {
    const p = await planSync(side({ "/r/a": f(5), "/r/b": f(7) }), side({ "/r/a": f(5) }));
    expect(p.items).toEqual([{ rel: "", name: "b", size: 7, reason: "novo" }]);
    expect(p.bytes).toBe(7);
    expect(summarizePlan(p)).toBe("1 novo");
  });
  it("tamanho diferente é alterado; data mais nova (além da folga) é mais novo; dentro da folga é igual", async () => {
    const src = side({ "/r/a": f(5, 200), "/r/b": f(5, 200), "/r/c": f(5, 101) });
    const dst = side({ "/r/a": f(9, 100), "/r/b": f(5, 100), "/r/c": f(5, 100) });
    const p = await planSync(src, dst);
    expect(p.items.map((i) => [i.name, i.reason])).toEqual([["a", "alterado"], ["b", "mais novo"]]);
    expect(summarizePlan(p)).toBe("1 alterado, 1 mais novo");
  });
  it("destino mais novo que a origem não é sobrescrito (nunca volta no tempo)", async () => {
    const p = await planSync(side({ "/r/a": f(5, 100) }), side({ "/r/a": f(5, 500) }));
    expect(p.items).toEqual([]);
    expect(summarizePlan(p)).toBe("nada a copiar");
  });
  it("pastas novas viram mkdirs (do pai para o filho) e seus arquivos são todos novos", async () => {
    const src = side({ "/r/x": d, "/r/x/y": d, "/r/x/y/z.txt": f(3), "/r/x/w.txt": f(2), "/r/t.txt": f(1) });
    const p = await planSync(src, side({ "/r/t.txt": f(1) }));
    expect(p.mkdirs).toEqual(["x", "x/y"]);
    expect(p.items.map((i) => `${i.rel}/${i.name}`).sort()).toEqual(["x/w.txt", "x/y/z.txt"]);
  });
  it("pasta que já existe entra para comparar o que há dentro", async () => {
    const src = side({ "/r/x": d, "/r/x/a": f(1), "/r/x/b": f(2) });
    const dst = side({ "/r/x": d, "/r/x/a": f(1) });
    const p = await planSync(src, dst);
    expect(p.mkdirs).toEqual([]);
    expect(p.items).toEqual([{ rel: "x", name: "b", size: 2, reason: "novo" }]);
  });
  it("nunca apaga: o que só existe no destino não aparece no plano", async () => {
    const p = await planSync(side({ "/r/a": f(1) }), side({ "/r/a": f(1), "/r/so-aqui": f(9) }));
    expect(p.items).toEqual([]);
  });
  it("conflitos de tipo e links são ignorados com o motivo", async () => {
    const src = side({ "/r/a": f(1), "/r/p": d, "/r/p/q": f(1), "/r/lk": { kind: "file", size: 1, symlink: true } });
    const dst = side({ "/r/a": d, "/r/p": f(3) });
    const p = await planSync(src, dst);
    expect(p.items).toEqual([]);
    expect(p.skipped.sort()).toEqual(["a (no destino é uma pasta)", "lk (link ou item especial)", "p (no destino é um arquivo)"]);
  });
  it("para no limite de arquivos e avisa", async () => {
    const files: Record<string, Node> = {};
    for (let i = 0; i < 10; i++) files[`/r/f${i}`] = f(1);
    const p = await planSync(side(files), side({}), 4);
    expect(p.truncated).toBe(true);
    expect(p.items.length).toBe(4);
  });
  it("sem data em um dos lados só o tamanho decide", async () => {
    const p = await planSync(side({ "/r/a": f(5, 900) }), side({ "/r/a": { kind: "file", size: 5, modified: null } }));
    expect(p.items).toEqual([]);
  });
});
