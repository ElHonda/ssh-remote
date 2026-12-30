import { afterEach, describe, expect, it, vi } from "vitest";
import { lastSidebarMin, rememberSidebarMin } from "./sidebar";

afterEach(() => vi.unstubAllGlobals());

const stub = (store: Map<string, string>) =>
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });

describe("estado da barra lateral", () => {
  it("começa aberta", () => {
    stub(new Map());
    expect(lastSidebarMin()).toBe(false);
  });
  it("lembra mínima e aberta", () => {
    stub(new Map());
    rememberSidebarMin(true);
    expect(lastSidebarMin()).toBe(true);
    rememberSidebarMin(false);
    expect(lastSidebarMin()).toBe(false);
  });
  it("valor desconhecido vale aberta", () => {
    stub(new Map([["sshr.sidebar.min", "talvez"]]));
    expect(lastSidebarMin()).toBe(false);
  });
  it("sem armazenamento não quebra", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); } });
    expect(lastSidebarMin()).toBe(false);
    expect(() => rememberSidebarMin(true)).not.toThrow();
  });
});
