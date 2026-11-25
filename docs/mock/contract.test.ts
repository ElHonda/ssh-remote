import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");

/** Comandos expostos pelo backend real (`generate_handler!` em lib.rs). */
function realCommands(): string[] {
  const lib = readFileSync(join(root, "src-tauri/src/lib.rs"), "utf8");
  const block = lib.match(/generate_handler!\[([\s\S]*?)\]/)?.[1] ?? "";
  return [...block.matchAll(/(?:commands|popout)::(\w+)/g)].map((m) => m[1]);
}

/** Comandos chamados pelo frontend: `invoke("nome")` e `invoke<...>("nome")`. */
function frontendCommands(): string[] {
  const out = new Set<string>();
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f) && !/\.test\./.test(f)) {
        for (const m of readFileSync(p, "utf8").matchAll(/invoke(?:<[^>]*>)?\(\s*"([\w:|]+)"/g)) out.add(m[1]);
      }
    }
  };
  walk(join(root, "src"));
  return [...out];
}

/** Carrega o simulador num ambiente falso e devolve os comandos que ele implementa. */
function mockCommands(): string[] {
  const code = readFileSync(join(__dirname, "tauri-mock.js"), "utf8");
  const store = new Map<string, string>();
  const win: Record<string, unknown> = {};
  const sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  new Function("window", "sessionStorage", code)(win, sessionStorage);
  return (win.__mock as { commands: string[] }).commands;
}

describe("simulador do backend x backend real", () => {
  const real = realCommands();
  const mock = mockCommands();
  const plugin = (c: string) => c.startsWith("plugin:");

  it("lê os comandos reais (sanidade do parser)", () => {
    expect(real.length).toBeGreaterThan(15);
    expect(real).toContain("session_open");
  });

  it("todo comando real tem simulação", () => {
    expect(real.filter((c) => !mock.includes(c)), "comandos do backend sem simulação").toEqual([]);
  });

  it("todo invoke do frontend tem simulação (inclusive plugins)", () => {
    const front = frontendCommands();
    expect(front.length).toBeGreaterThan(15);
    // `ask` e `open` do plugin de diálogo são chamados pela biblioteca, não por invoke() literal no app.
    expect(front.filter((c) => !mock.includes(c)), "invoke sem simulação").toEqual([]);
  });

  it("o simulador não tem comandos que o backend deixou de ter", () => {
    expect(mock.filter((c) => !plugin(c) && !real.includes(c)), "simulação órfã").toEqual([]);
  });

  it("simula o plugin de diálogo usado pelo app (ask/open)", () => {
    expect(mock).toContain("plugin:dialog|message");
    expect(mock).toContain("plugin:dialog|open");
  });

  it("simula o plugin de eventos usado pelo app (listen/emit)", () => {
    expect(mock).toContain("plugin:event|listen");
    expect(mock).toContain("plugin:event|emit");
    expect(mock).toContain("plugin:event|unlisten");
  });
});
