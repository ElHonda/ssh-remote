import { describe, expect, it } from "vitest";
import { COLOR_NONE, PALETTE, colorHex, displayColors } from "./colors";
import type { Connection, Folder, Node } from "../types";

const c = (id: string, color?: string | null): Connection => ({
  kind: "connection", id, name: id, host: "h", port: 22, user: "u", protocol: "ssh2", description: "", panel: "", use_agent: false, color,
});
const f = (id: string, children: Node[], color?: string | null): Folder => ({ kind: "folder", id, name: id, children, color });

describe("paleta", () => {
  it("tem ids únicos e hexadecimais válidos", () => {
    expect(new Set(PALETTE.map((p) => p.id)).size).toBe(PALETTE.length);
    for (const p of PALETTE) expect(p.hex).toMatch(/^#[0-9a-f]{6}$/);
  });
  it("ignora id vazio, none ou desconhecido", () => {
    expect(colorHex("blue")).toBe("#60a5fa");
    expect(colorHex(null)).toBeUndefined();
    expect(colorHex("")).toBeUndefined();
    expect(colorHex(COLOR_NONE)).toBeUndefined();
    expect(colorHex("magenta-do-futuro")).toBeUndefined();
  });
});

describe("displayColors", () => {
  it("o item usa a própria cor; sem ela, a da pasta mais próxima, marcada como herdada", () => {
    const tree: Node[] = [f("prod", [c("a"), c("b", "green"), f("sub", [c("d")]), f("sub2", [c("e")], "blue")], "red"), c("solto")];
    const out = displayColors(tree);
    expect(out.a).toEqual({ hex: colorHex("red"), inherited: true });
    expect(out.b).toEqual({ hex: colorHex("green"), inherited: false });
    expect(out.d).toEqual({ hex: colorHex("red"), inherited: true }); // atravessa pastas sem cor
    expect(out.e).toEqual({ hex: colorHex("blue"), inherited: true }); // a pasta de dentro vence
    expect(out.prod).toEqual({ hex: colorHex("red"), inherited: false });
    expect(out.solto).toBeUndefined();
  });
  it("cor desconhecida no item cai para a herdada", () => {
    const out = displayColors([f("p", [c("a", "xyz")], "teal")]);
    expect(out.a).toEqual({ hex: colorHex("teal"), inherited: true });
  });
  it('"none" bloqueia a herança no próprio item; filhos com Herdar ainda veem a pasta de cima', () => {
    const tree: Node[] = [f("prod", [c("sem", COLOR_NONE), c("herda"), f("sub", [c("neto")], COLOR_NONE)], "red")];
    const out = displayColors(tree);
    expect(out.sem).toBeUndefined();
    expect(out.herda).toEqual({ hex: colorHex("red"), inherited: true });
    expect(out.sub).toBeUndefined();
    expect(out.neto).toEqual({ hex: colorHex("red"), inherited: true });
  });
});
