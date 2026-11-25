import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { planBuild } from "./plan";

describe("planBuild: plataformas", () => {
  it("all compila Windows, Linux e macOS, nessa ordem", () => {
    const p = planBuild({ version: "1.2.3", platform: "all" });
    expect(p.matrix.include.map((t) => t.name)).toEqual(["windows", "linux", "macos"]);
  });
  it("windows, linux e macos compilam só a escolhida", () => {
    expect(planBuild({ version: "1.0.0", platform: "windows" }).matrix.include).toEqual([{ name: "windows", os: "windows-latest" }]);
    expect(planBuild({ version: "1.0.0", platform: "linux" }).matrix.include).toEqual([{ name: "linux", os: "ubuntu-22.04" }]);
    expect(planBuild({ version: "1.0.0", platform: "macos" }).matrix.include).toEqual([{ name: "macos", os: "macos-latest" }]);
  });
  it("ignora maiúsculas e espaços", () => {
    expect(planBuild({ version: "1.0.0", platform: " ALL " }).matrix.include).toHaveLength(3);
    expect(planBuild({ version: "1.0.0", platform: "Windows" }).matrix.include[0].name).toBe("windows");
    expect(planBuild({ version: "1.0.0", platform: " macOS " }).matrix.include[0].name).toBe("macos");
  });
  it.each(["", "mac", "osx", "windows,linux", "linux windows", "al", "*"])("recusa a plataforma %j", (platform) => {
    expect(() => planBuild({ version: "1.0.0", platform })).toThrow(/plataforma inválida/);
  });
  it("cada alvo tem um runner distinto e nome único", () => {
    const inc = planBuild({ version: "1.0.0", platform: "all" }).matrix.include;
    expect(new Set(inc.map((t) => t.os)).size).toBe(inc.length);
    expect(new Set(inc.map((t) => t.name)).size).toBe(inc.length);
  });
});

describe("planBuild: versão", () => {
  it("normaliza o v inicial e os espaços", () => {
    expect(planBuild({ version: "v1.2.3", platform: "all" }).version).toBe("1.2.3");
    expect(planBuild({ version: " 2.0.1 ", platform: "all" }).version).toBe("2.0.1");
  });
  it.each(["", "1.2", "1.2.3-rc.1", "abc", "1.2.3.4", "99999.0.0"])("recusa a versão %j com mensagem clara", (version) => {
    expect(() => planBuild({ version, platform: "all" })).toThrow(/versão inválida.*X\.Y\.Z/);
  });
  it("a versão é validada antes da plataforma", () => {
    expect(() => planBuild({ version: "x", platform: "osx" })).toThrow(/versão inválida/);
  });
});

describe("planBuild: publicar", () => {
  it.each([["true", true], ["TRUE", true], [" true ", true], ["false", false], ["", false], [undefined, false], ["yes", false], ["1", false]] as const)("publish %j -> %s", (publish, esperado) => {
    expect(planBuild({ version: "1.0.0", platform: "all", publish }).publish).toBe(esperado);
  });
});

describe("script como o workflow o executa (GITHUB_OUTPUT)", () => {
  const run = (env: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "plan-"));
    const out = join(dir, "output");
    writeFileSync(out, "");
    const r = spawnSync("npx", ["tsx", join(import.meta.dirname, "plan.ts")], { env: { ...process.env, GITHUB_OUTPUT: out, ...env }, encoding: "utf8" });
    const written = readFileSync(out, "utf8");
    rmSync(dir, { recursive: true, force: true });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, written };
  };

  it("escreve version, matrix e publish no arquivo de saída", () => {
    const r = run({ INPUT_VERSION: "v3.4.5", INPUT_PLATFORM: "linux", INPUT_PUBLISH: "true" });
    expect(r.status).toBe(0);
    const lines = Object.fromEntries(r.written.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
    expect(lines.version).toBe("3.4.5");
    expect(lines.publish).toBe("true");
    expect(JSON.parse(lines.matrix)).toEqual({ include: [{ name: "linux", os: "ubuntu-22.04" }] });
  }, 30_000);

  it("entrada inválida sai com erro 1 e anotação ::error::, sem escrever saídas", () => {
    const r = run({ INPUT_VERSION: "1.2", INPUT_PLATFORM: "all" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/^::error::versão inválida/m);
    expect(r.written).toBe("");
  }, 30_000);

  it("sem nenhuma entrada, falha em vez de assumir padrões", () => {
    const r = run({ INPUT_VERSION: "", INPUT_PLATFORM: "" });
    expect(r.status).toBe(1);
  }, 30_000);
});
