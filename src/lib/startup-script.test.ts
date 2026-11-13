import { describe, expect, it } from "vitest";
import { MAX_SCRIPT_CHARS, MAX_SCRIPT_LINES, StartupRunner, scriptLines, validateScript } from "./startup-script";

describe("scriptLines", () => {
  it("ignora linhas em branco e espaços no fim, mantendo a ordem", () => {
    expect(scriptLines("cd /var/log  \r\n\r\n  ls -la\n\n")).toEqual(["cd /var/log", "  ls -la"]);
    expect(scriptLines(null)).toEqual([]);
    expect(scriptLines("   \n\t\n")).toEqual([]);
  });
});

describe("validateScript", () => {
  it("aceita texto comum e vazio", () => {
    expect(validateScript("")).toBeNull();
    expect(validateScript("cd /srv\nexport A=1")).toBeNull();
  });
  it("recusa grande demais, linhas demais e caracteres de controle", () => {
    expect(validateScript("x".repeat(MAX_SCRIPT_CHARS + 1))).toMatch(/grande demais/);
    expect(validateScript(Array.from({ length: MAX_SCRIPT_LINES + 1 }, (_, i) => `echo ${i}`).join("\n"))).toMatch(/linhas demais/);
    expect(validateScript("echo a\x07b")).toMatch(/controle/);
    expect(validateScript("echo a\x1b[31m")).toMatch(/controle/);
  });
});

/** Terminal falso: o prompt volta alguns "ticks" depois de cada linha enviada. */
function fake(opts: { promptAfter?: number; neverReady?: boolean } = {}) {
  let now = 0;
  let busyUntil = 0;
  const sent: string[] = [];
  const progress: ({ step: number; total: number } | null)[] = [];
  const deps = {
    send: (d: string) => { sent.push(d); busyUntil = now + (opts.promptAfter ?? 200); },
    ready: () => !opts.neverReady && now >= busyUntil,
    onProgress: (p: { step: number; total: number } | null) => progress.push(p),
    sleep: async (ms: number) => { now += ms; },
    firstPromptMs: 1000,
    perLineMs: 1000,
  };
  return { deps, sent, progress };
}

describe("StartupRunner", () => {
  it("digita as linhas em ordem, cada uma com Enter, esperando o prompt entre elas", async () => {
    const f = fake();
    const r = await new StartupRunner(f.deps).run(["cd /srv", "ls", "echo pronto"]);
    expect(r).toBe("done");
    expect(f.sent).toEqual(["cd /srv\r", "ls\r", "echo pronto\r"]);
    expect(f.progress.at(-1)).toBeNull();
    expect(f.progress.filter(Boolean).map((p) => p!.step)).toEqual([0, 1, 2, 3]);
  });

  it("não envia nada enquanto o primeiro prompt não aparece (e desiste no tempo limite)", async () => {
    const f = fake({ neverReady: true });
    expect(await new StartupRunner(f.deps).run(["ls"])).toBe("timeout");
    expect(f.sent).toEqual([]);
  });

  it("uma linha que nunca termina interrompe o script (sem mandar as próximas)", async () => {
    const f = fake({ promptAfter: 10_000 });
    expect(await new StartupRunner(f.deps).run(["sleep 999", "ls"])).toBe("timeout");
    expect(f.sent).toEqual(["sleep 999\r"]);
  });

  it("cancelar para na hora e não envia mais nada", async () => {
    const f = fake();
    const runner = new StartupRunner(f.deps);
    const orig = f.deps.send;
    f.deps.send = (d: string) => { orig(d); runner.cancel(); };
    expect(await runner.run(["a", "b", "c"])).toBe("cancelled");
    expect(f.sent).toEqual(["a\r"]);
  });

  it("script vazio não faz nada", async () => {
    const f = fake();
    expect(await new StartupRunner(f.deps).run([])).toBe("done");
    expect(f.sent).toEqual([]);
  });
});
