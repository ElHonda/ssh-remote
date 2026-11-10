import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Autosave } from "./autosave";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Armazenamento falso: registra gravações e a concorrência máxima. */
function store(opts: { delay?: number; failTimes?: number } = {}) {
  const s = { saved: [] as unknown[], running: 0, maxRunning: 0, failLeft: opts.failTimes ?? 0, attempts: 0 };
  const save = async (v: unknown) => {
    s.attempts++;
    s.running++;
    s.maxRunning = Math.max(s.maxRunning, s.running);
    if (opts.delay) await new Promise((r) => setTimeout(r, opts.delay));
    s.running--;
    if (s.failLeft > 0) { s.failLeft--; throw new Error("disco cheio"); }
    s.saved.push(v);
  };
  return { s, save };
}

describe("Autosave", () => {
  it("antes de enable() descarta pedidos (não sobrescreve o layout salvo com um vazio)", async () => {
    const { s, save } = store();
    const a = new Autosave<number>({ save });
    a.request(() => 1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.saved).toEqual([]);
    a.enable();
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.saved).toEqual([]); // o pedido descartado não reaparece
    a.request(() => 2);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.saved).toEqual([2]);
  });

  it("enable(saveNow) grava o estado atual imediatamente", async () => {
    const { s, save } = store();
    const a = new Autosave<string>({ save });
    a.enable(() => "vazio");
    await vi.advanceTimersByTimeAsync(0);
    expect(s.saved).toEqual(["vazio"]);
  });

  it("debounce: vários pedidos viram uma gravação com o valor mais recente, no instante exato", async () => {
    const { s, save } = store();
    const a = new Autosave<number>({ save, delayMs: 500 });
    a.enable();
    a.request(() => 1);
    await vi.advanceTimersByTimeAsync(300);
    a.request(() => 2);
    await vi.advanceTimersByTimeAsync(300); // 600ms desde o 1º, 300 desde o 2º
    expect(s.saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(199);
    expect(s.saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.saved).toEqual([2]);
  });

  it("o snapshot é lido na hora de gravar, não na hora do pedido", async () => {
    const { s, save } = store();
    const a = new Autosave<number>({ save });
    a.enable();
    let v = 1;
    a.request(() => v);
    v = 9;
    await vi.advanceTimersByTimeAsync(500);
    expect(s.saved).toEqual([9]);
  });

  it("markSaved evita regravar o que acabou de ser lido", async () => {
    const { s, save } = store();
    const a = new Autosave<number>({ save });
    a.markSaved(4);
    a.enable();
    a.request(() => 4);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.saved).toEqual([]);
    a.request(() => 5);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.saved).toEqual([5]);
  });

  it("não regrava valor idêntico (inclusive o estado inicial já persistido)", async () => {
    const { s, save } = store();
    const a = new Autosave<{ x: number }>({ save, initial: { x: 1 } });
    a.enable();
    a.request(() => ({ x: 1 }));
    await vi.advanceTimersByTimeAsync(500);
    expect(s.saved).toEqual([]);
    a.request(() => ({ x: 2 }));
    await vi.advanceTimersByTimeAsync(500);
    a.request(() => ({ x: 2 }));
    await vi.advanceTimersByTimeAsync(500);
    expect(s.saved).toEqual([{ x: 2 }]);
  });

  it("nunca grava em paralelo: pedido durante gravação roda depois, com o valor novo", async () => {
    const { s, save } = store({ delay: 1000 });
    const a = new Autosave<number>({ save, delayMs: 100 });
    a.enable();
    let v = 1;
    a.request(() => v);
    await vi.advanceTimersByTimeAsync(100); // 1ª gravação começa (dura 1000ms)
    v = 2;
    a.request(() => v);
    await vi.advanceTimersByTimeAsync(100); // 2º disparo cai durante a 1ª
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.saved).toEqual([1, 2]);
    expect(s.maxRunning).toBe(1);
  });

  it("falha de gravação chama onError e a próxima mudança tenta de novo (mesmo valor)", async () => {
    const onError = vi.fn();
    const { s, save } = store({ failTimes: 1 });
    const a = new Autosave<number>({ save, onError });
    a.enable();
    a.request(() => 7);
    await vi.advanceTimersByTimeAsync(500);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(s.saved).toEqual([]);
    a.request(() => 7); // idêntico, mas a anterior não foi persistida: deve gravar
    await vi.advanceTimersByTimeAsync(500);
    expect(s.saved).toEqual([7]);
  });

  it("snapshot que lança não derruba nada", async () => {
    const onError = vi.fn();
    const { s, save } = store();
    const a = new Autosave<number>({ save, onError });
    a.enable();
    a.request(() => { throw new Error("layout inválido"); });
    await vi.advanceTimersByTimeAsync(500);
    expect(onError).toHaveBeenCalledTimes(1);
    a.request(() => 3);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.saved).toEqual([3]);
  });

  it("flush grava o pendente sem esperar o debounce e aguarda a gravação terminar", async () => {
    const { s, save } = store({ delay: 200 });
    const a = new Autosave<number>({ save, delayMs: 10_000 });
    a.enable();
    a.request(() => 5);
    const p = a.flush();
    await vi.advanceTimersByTimeAsync(200);
    await p;
    expect(s.saved).toEqual([5]);
    await a.flush(); // nada pendente: resolve
  });

  it("flush (usado na limpeza do efeito do React) mantém a instância utilizável", async () => {
    // Regressão: o StrictMode roda efeito -> limpeza -> efeito; a limpeza não pode "matar" o autosave.
    const { s, save } = store();
    const a = new Autosave<number>({ save });
    a.enable();
    await a.flush(); // 1ª limpeza do StrictMode
    a.request(() => 8);
    await vi.advanceTimersByTimeAsync(500);
    expect(s.saved).toEqual([8]);
  });

  it("dispose descarta o pendente e ignora pedidos futuros", async () => {
    const { s, save } = store();
    const a = new Autosave<number>({ save });
    a.enable();
    a.request(() => 1);
    a.dispose();
    a.request(() => 2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.saved).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  describe("propriedades (sementes)", () => {
    const rng = (seed: number) => { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); };
    for (let seed = 1; seed <= 120; seed++) {
      it(`semente ${seed}: o último valor pedido é o persistido; nunca em paralelo; sem gravações a mais`, async () => {
        const r = rng(seed);
        const { s, save } = store({ delay: Math.floor(r() * 300), failTimes: r() < 0.3 ? 2 : 0 });
        const errors: unknown[] = [];
        const a = new Autosave<number>({ save, delayMs: 100, onError: (e) => errors.push(e) });
        a.enable();
        let latest = -1;
        let requests = 0;
        for (let i = 0; i < 60; i++) {
          if (r() < 0.7) { const v = Math.floor(r() * 5); latest = v; requests++; a.request(() => v); }
          await vi.advanceTimersByTimeAsync(Math.floor(r() * 250));
        }
        // Pode ter sobrado falha simulada: um pedido final garante nova tentativa do último valor.
        a.request(() => latest);
        await vi.advanceTimersByTimeAsync(10_000);
        await a.flush();
        if (requests > 0) expect(s.saved.at(-1)).toBe(latest);
        expect(s.maxRunning).toBeLessThanOrEqual(1);
        expect(s.attempts).toBeLessThanOrEqual(requests + 1 + errors.length);
        expect(vi.getTimerCount()).toBe(0);
      });
    }
  });
});
