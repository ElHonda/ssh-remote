import { describe, expect, it } from "vitest";
import { connectionUsage, orphanPanels, parseLayout, sessionCount } from "./layout";
import real from "./__fixtures__/dockview-layout.json";

const panel = (connId: unknown, extra: Record<string, unknown> = {}) => ({
  id: "x", contentComponent: "terminal", title: "T", params: { connId, host: "h", port: 22 }, ...extra,
});

const layout = {
  grid: { root: { type: "leaf" }, width: 1000, height: 800, orientation: "HORIZONTAL" },
  panels: { p1: panel("c1", { title: "Um" }), p2: panel("c2", { title: "Dois" }), p3: panel("c1", { title: "Um de novo" }) },
  activeGroup: "g1",
};

describe("parseLayout", () => {
  it("lê painéis de terminal com conexão e título", () => {
    expect(parseLayout(layout)).toEqual([
      { id: "p1", connId: "c1", title: "Um" },
      { id: "p2", connId: "c2", title: "Dois" },
      { id: "p3", connId: "c1", title: "Um de novo" },
    ]);
  });
  it("ignora painéis de outro componente, sem params ou sem connId", () => {
    const raw = { panels: {
      a: panel("c1"), b: panel("c2", { contentComponent: "outro" }), c: { contentComponent: "terminal" },
      d: panel(""), e: panel(42), f: panel(null), g: { contentComponent: "terminal", params: "x" },
    } };
    expect(parseLayout(raw)?.map((p) => p.id)).toEqual(["a"]);
  });
  it("título ausente ou inválido cai para o id da conexão", () => {
    expect(parseLayout({ panels: { a: panel("c9", { title: 5 }) } })).toEqual([{ id: "a", connId: "c9", title: "c9" }]);
  });
  it("devolve null para qualquer coisa que não seja um layout", () => {
    for (const bad of [null, undefined, 0, 1, "texto", true, [], [1, 2], {}, { panels: null }, { panels: [] }, { panels: "x" }]) {
      expect(parseLayout(bad), JSON.stringify(bad)).toBeNull();
    }
  });
  it("nunca lança com lixo aninhado (fuzz estrutural)", () => {
    const rng = (seed: number) => { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); };
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      const junk = (d: number): unknown => {
        const k = Math.floor(r() * 8);
        if (d > 3 || k < 3) return [null, undefined, 1, "s", true, NaN][Math.floor(r() * 6)];
        if (k < 5) return Array.from({ length: Math.floor(r() * 3) }, () => junk(d + 1));
        const o: Record<string, unknown> = {};
        for (const key of ["panels", "params", "connId", "contentComponent", "title", "x"]) if (r() < 0.6) o[key] = junk(d + 1);
        return o;
      };
      expect(() => parseLayout(junk(0)), `semente ${seed}`).not.toThrow();
      expect(() => sessionCount(junk(0))).not.toThrow();
    }
  });
});

describe("derivados", () => {
  it("sessionCount", () => {
    expect(sessionCount(layout)).toBe(3);
    expect(sessionCount({ panels: {} })).toBe(0);
    expect(sessionCount("lixo")).toBe(0);
  });
  it("orphanPanels aponta painéis de conexões que não existem mais", () => {
    expect(orphanPanels(layout, new Set(["c1"])).map((p) => p.id)).toEqual(["p2"]);
    expect(orphanPanels(layout, new Set(["c1", "c2"]))).toEqual([]);
    expect(orphanPanels(layout, new Set()).map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(orphanPanels(null, new Set())).toEqual([]);
  });
  it("connectionUsage conta duplicatas", () => {
    expect([...connectionUsage(layout)]).toEqual([["c1", 2], ["c2", 1]]);
  });
});

describe("layout real gerado pelo dockview (fixture capturada do app)", () => {
  it("é lido como painéis de terminal com conexão e título", () => {
    const panels = parseLayout(real);
    expect(panels).not.toBeNull();
    expect(panels!.length).toBeGreaterThanOrEqual(1);
    for (const p of panels!) {
      expect(p.connId).toMatch(/^[0-9a-f-]{36}$/);
      expect(p.title.length).toBeGreaterThan(0);
    }
    expect(sessionCount(real)).toBe(panels!.length);
  });
  it("tem a forma que o restante do app assume (grid, panels, activeGroup)", () => {
    expect(Object.keys(real).sort()).toEqual(["activeGroup", "grid", "panels"]);
  });
  it("todos os painéis ficam órfãos se nenhuma conexão existir mais", () => {
    expect(orphanPanels(real, new Set()).length).toBe(sessionCount(real));
  });
});

import { withoutPopouts } from "./layout";

describe("withoutPopouts", () => {
  const panel = (id: string) => ({ id, contentComponent: "terminal", title: id, params: { connId: id } });
  const base = {
    grid: { root: { type: "leaf", data: { views: ["a"], activeView: "a", id: "1" } } },
    panels: { a: panel("a"), b: panel("b"), c: panel("c") },
    activeGroup: "1",
  };

  it("sem janelas separadas devolve o mesmo objeto, intacto", () => {
    expect(withoutPopouts(base)).toBe(base);
    const empty = { ...base, popoutGroups: [] };
    expect(withoutPopouts(empty)).toBe(empty);
  });

  it("remove os grupos separados e os painéis que só existiam neles", () => {
    const layout = {
      ...base,
      popoutGroups: [{ data: { views: ["b", "c"], activeView: "b", id: "2" }, position: { left: 1, top: 1, width: 800, height: 600 } }],
    };
    const out = withoutPopouts(layout) as Record<string, unknown>;
    expect(out.popoutGroups).toBeUndefined();
    expect(Object.keys(out.panels as object)).toEqual(["a"]);
    expect(out.grid).toBe(layout.grid); // o resto não muda
    expect(out.activeGroup).toBe("1");
  });

  it("não altera o objeto original", () => {
    const layout = { ...base, popoutGroups: [{ data: { views: ["b"], id: "2" } }] };
    const copy = JSON.stringify(layout);
    withoutPopouts(layout);
    expect(JSON.stringify(layout)).toBe(copy);
  });

  it("o que sobra é restaurável pelos leitores existentes (conta só as sessões da grade)", () => {
    const layout = { ...base, popoutGroups: [{ data: { views: ["b", "c"], id: "2" } }] };
    expect(sessionCount(withoutPopouts(layout))).toBe(1);
  });

  it("aceita lixo sem estourar", () => {
    for (const v of [null, undefined, 3, "x", [], { popoutGroups: "não é lista" }, { popoutGroups: [null, 3, {}], panels: {} }]) {
      expect(() => withoutPopouts(v)).not.toThrow();
    }
  });
});
