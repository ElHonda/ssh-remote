import { describe, expect, it } from "vitest";
import { buildCommandsExport, parseCommandsExport, remapScopes } from "./commands-io";

const conns = [{ id: "a", name: "web-01" }, { id: "b", name: "web-02" }];
const data = { a: [{ c: "ls", n: 1, t: 1 }], b: [{ c: "df", n: 2, t: 2 }], morta: [{ c: "x", n: 1, t: 1 }] };

describe("exportar e importar comandos", () => {
  it("exporta só conexões que existem, e só a escolhida quando há filtro", () => {
    const all = JSON.parse(buildCommandsExport(data, conns, null));
    expect(Object.keys(all.history)).toEqual(["a", "b"]);
    expect(all.names).toEqual({ a: "web-01", b: "web-02" });
    expect(Object.keys(JSON.parse(buildCommandsExport(data, conns, "b")).history)).toEqual(["b"]);
  });
  it("ida e volta", () => {
    const p = parseCommandsExport(buildCommandsExport(data, conns, null));
    expect(typeof p).not.toBe("string");
    if (typeof p !== "string") expect(remapScopes(p, conns).history).toEqual({ a: data.a, b: data.b });
  });
  it("recusa arquivos que não são do app", () => {
    expect(parseCommandsExport("lixo")).toMatch(/não é uma exportação/);
    expect(parseCommandsExport('{"format":"x"}')).toMatch(/não é uma exportação/);
    expect(parseCommandsExport('{"format":"ssh-remote-commands","version":9,"history":{}}')).toMatch(/versão/);
    expect(parseCommandsExport('{"format":"ssh-remote-commands","version":1}')).toMatch(/não tem comandos/);
  });
  it("casa por id, depois por nome único, e conta o que sobra", () => {
    const p = { names: { z1: "web-02", z2: "sumiu", z3: "dup" }, history: { a: data.a, z1: data.b, z2: data.a, z3: data.a } };
    const r = remapScopes(p, [...conns, { id: "d1", name: "dup" }, { id: "d2", name: "dup" }]);
    expect(Object.keys(r.history).sort()).toEqual(["a", "b"]);
    expect(r.skipped.sort()).toEqual(["dup", "sumiu"]);
  });
});
