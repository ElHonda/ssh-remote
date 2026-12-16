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
    // Os plugins de eventos e da área de transferência são chamados pela biblioteca, não por invoke() literal no app.
    expect(front.filter((c) => !mock.includes(c)), "invoke sem simulação").toEqual([]);
  });

  it("o simulador não tem comandos que o backend deixou de ter", () => {
    expect(mock.filter((c) => !plugin(c) && !real.includes(c)), "simulação órfã").toEqual([]);
  });

  it("o app usa o seletor de arquivos próprio: nada importa o plugin de diálogo do sistema nem o simulador o finge", () => {
    const uses: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f) && readFileSync(p, "utf8").includes("@tauri-apps/plugin-dialog")) uses.push(p);
      }
    };
    walk(join(root, "src"));
    expect(uses, "arquivos que ainda usam o diálogo nativo").toEqual([]);
    expect(mock.filter((c) => c.startsWith("plugin:dialog|"))).toEqual([]);
    expect(readFileSync(join(root, "src-tauri/Cargo.toml"), "utf8")).not.toContain("tauri-plugin-dialog");
  });

  it("simula o plugin de eventos usado pelo app (listen/emit)", () => {
    expect(mock).toContain("plugin:event|listen");
    expect(mock).toContain("plugin:event|emit");
    expect(mock).toContain("plugin:event|unlisten");
  });
});
