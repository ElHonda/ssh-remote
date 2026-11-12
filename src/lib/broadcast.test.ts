import { describe, expect, it, vi } from "vitest";
import { Broadcast } from "./broadcast";

const make = () => {
  const b = new Broadcast();
  const got: Record<string, string[]> = { a: [], b: [], c: [], d: [] };
  for (const id of Object.keys(got)) b.registerReceiver(id, (d) => { got[id].push(d); });
  return { b, got };
};

describe("Broadcast", () => {
  it("o que se digita numa sessão marcada chega às outras marcadas, e só a elas", () => {
    const { b, got } = make();
    b.start(["a", "b", "c"]);
    expect(b.fanout("a", "ls\r")).toBe(2);
    expect(got).toEqual({ a: [], b: ["ls\r"], c: ["ls\r"], d: [] });
  });

  it("uma sessão fora da transmissão não transmite, mesmo com a transmissão ligada", () => {
    const { b, got } = make();
    b.start(["a", "b"]);
    expect(b.fanout("d", "rm -rf /\r")).toBe(0);
    expect(got).toEqual({ a: [], b: [], c: [], d: [] });
  });

  it("sem transmissão, nada é entregue", () => {
    const { b, got } = make();
    expect(b.fanout("a", "x")).toBe(0);
    expect(got.b).toEqual([]);
  });

  it("menos de duas sessões não é transmissão", () => {
    const { b } = make();
    expect(b.start(["a"])).toBe(false);
    expect(b.start([])).toBe(false);
    expect(b.start(["a", "a"])).toBe(false); // repetido conta uma vez
    expect(b.active).toBe(false);
    expect(b.start(["a", "b"])).toBe(true);
  });

  it("parar encerra e é inofensivo repetido", () => {
    const { b } = make();
    b.start(["a", "b"]);
    b.stop();
    b.stop();
    expect(b.active).toBe(false);
    expect(b.fanout("a", "x")).toBe(0);
  });

  it("uma sessão que fecha sai; sobrando uma só, a transmissão acaba", () => {
    const { b, got } = make();
    b.start(["a", "b", "c"]);
    expect(b.forget("c")).toBe(false); // ainda há duas
    b.fanout("a", "1");
    expect(got.c).toEqual([]);
    expect(b.forget("b")).toBe(true); // sobrou só a
    expect(b.active).toBe(false);
    expect(b.fanout("a", "2")).toBe(0);
  });

  it("esquecer uma sessão que não participava não mexe na transmissão", () => {
    const { b } = make();
    b.start(["a", "b"]);
    expect(b.forget("d")).toBe(false);
    expect(b.active).toBe(true);
  });

  it("um receptor que recusa (sessão caída: devolve false) não conta como entregue", () => {
    const b = new Broadcast();
    b.registerReceiver("a", () => true);
    b.registerReceiver("b", () => false);
    b.registerReceiver("c", () => true);
    b.start(["a", "b", "c"]);
    expect(b.fanout("a", "x")).toBe(1); // só c recebeu
  });

  it("um membro sem receptor registrado (terminal ainda subindo) é ignorado sem erro", () => {
    const b = new Broadcast();
    b.registerReceiver("a", () => true);
    b.start(["a", "b"]);
    expect(b.fanout("a", "x")).toBe(0);
  });

  it("cancelar o registro de um receptor antigo não remove o novo (recriar o terminal)", () => {
    const b = new Broadcast();
    const off = b.registerReceiver("a", () => true);
    const recv = vi.fn(() => true);
    b.registerReceiver("a", recv);
    off();
    b.registerReceiver("b", () => true);
    b.start(["a", "b"]);
    b.fanout("b", "x");
    expect(recv).toHaveBeenCalledWith("x");
  });

  it("avisa os assinantes a cada mudança, com um instantâneo estável entre elas", () => {
    const b = new Broadcast();
    const fn = vi.fn();
    const off = b.subscribe(fn);
    const s0 = b.getSnapshot();
    expect(b.getSnapshot()).toBe(s0);
    b.start(["a", "b"]);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(b.getSnapshot()).toEqual(["a", "b"]);
    expect(b.getSnapshot()).toBe(b.getSnapshot());
    b.stop();
    expect(fn).toHaveBeenCalledTimes(2);
    off();
    b.start(["a", "b"]);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
