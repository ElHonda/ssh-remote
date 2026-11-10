import { describe, expect, it } from "vitest";
import { looksLikeQuickConnect, parseQuickConnect } from "./quick";

describe("parseQuickConnect", () => {
  it("user@host", () => expect(parseQuickConnect("ana@srv.local")).toEqual({ user: "ana", host: "srv.local", port: 22 }));
  it("com porta", () => expect(parseQuickConnect("ana@10.0.0.5:2222")).toEqual({ user: "ana", host: "10.0.0.5", port: 2222 }));
  it("só host", () => expect(parseQuickConnect("srv")).toEqual({ user: "", host: "srv", port: 22 }));
  it("ipv6 com colchetes", () => expect(parseQuickConnect("root@[::1]:2200")).toEqual({ user: "root", host: "::1", port: 2200 }));
  it("comando ssh colado", () => {
    expect(parseQuickConnect("ssh ana@srv -p 2022")).toEqual({ user: "ana", host: "srv", port: 2022 });
    expect(parseQuickConnect("ssh -p 2022 ana@srv")).toEqual({ user: "ana", host: "srv", port: 2022 });
  });
  it("rejeita entradas inválidas", () => {
    for (const bad of ["", "   ", "@host", "ana@", "ana@host:99999", "ana@host:0", "a b c", "ana@ho st"]) {
      expect(parseQuickConnect(bad), bad).toBeNull();
    }
  });
  it("distingue busca de conexão rápida", () => {
    expect(looksLikeQuickConnect("backend")).toBe(false);
    expect(looksLikeQuickConnect("ana@srv")).toBe(true);
    expect(looksLikeQuickConnect("ssh srv")).toBe(true);
  });
});
