import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { planBuild } from "./plan";

/** Guarda as regras do workflow de compilação: só acionamento manual, entradas coerentes e sem injeção. */
const text = readFileSync(join(import.meta.dirname, "..", "..", ".github", "workflows", "build.yml"), "utf8");
type Step = { uses?: string; run?: string; with?: Record<string, unknown>; env?: Record<string, string>; if?: string };
type Job = { needs?: string | string[]; if?: string; permissions?: Record<string, string>; "runs-on": string; "timeout-minutes"?: number; steps: Step[]; strategy?: { matrix: string; "fail-fast"?: boolean } };
const wf = parse(text) as {
  on: Record<string, { inputs?: Record<string, { type: string; required?: boolean; default?: unknown; options?: string[] }> }>;
  permissions: Record<string, string>;
  concurrency: { group: string; "cancel-in-progress": boolean };
  jobs: Record<string, Job>;
};

describe("acionamento", () => {
  it("roda SOMENTE por acionamento manual (workflow_dispatch)", () => {
    expect(Object.keys(wf.on)).toEqual(["workflow_dispatch"]);
  });
  it("o `on` é um mapa com uma única chave (não a forma abreviada `on: [push]` nem `on: push`)", () => {
    expect(typeof wf.on).toBe("object");
    expect(Array.isArray(wf.on)).toBe(false);
    expect(text.match(/^on\s*:/gm)).toHaveLength(1);
  });
  it("nenhum job depende de evento externo (todos usam só as entradas do acionamento manual)", () => {
    expect(text).not.toMatch(/github\.event\.(pull_request|push|release|schedule)/);
  });
});

describe("entradas", () => {
  const inputs = wf.on.workflow_dispatch.inputs!;
  it("tem versão, plataforma e publicar", () => {
    expect(Object.keys(inputs).sort()).toEqual(["platform", "publish", "version"]);
  });
  it("a versão é obrigatória e o valor padrão é válido para o plano", () => {
    expect(inputs.version).toMatchObject({ type: "string", required: true });
    expect(() => planBuild({ version: String(inputs.version.default), platform: "all" })).not.toThrow();
  });
  it("a plataforma é uma escolha com todas as opções que o plano aceita (e só elas)", () => {
    expect(inputs.platform.type).toBe("choice");
    expect(inputs.platform.options).toEqual(["all", "windows", "linux", "macos"]);
    expect(inputs.platform.default).toBe("all");
    for (const platform of inputs.platform.options!) expect(() => planBuild({ version: "1.0.0", platform }), platform).not.toThrow();
  });
  it("publicar é booleano e desligado por padrão", () => {
    expect(inputs.publish).toMatchObject({ type: "boolean", default: false });
  });
});

describe("segurança", () => {
  const steps = Object.values(wf.jobs).flatMap((j) => j.steps);
  it("nenhuma entrada do usuário é interpolada dentro de `run:` (evita injeção de comando)", () => {
    for (const s of steps) expect(s.run ?? "", s.run).not.toMatch(/\$\{\{\s*(inputs\.|github\.event\.)/);
  });
  it("as entradas chegam aos scripts por variáveis de ambiente", () => {
    const plan = wf.jobs.plan.steps.find((s) => s.run?.includes("scripts/ci/plan.ts"))!;
    expect(Object.keys(plan.env ?? {}).sort()).toEqual(["INPUT_PLATFORM", "INPUT_PUBLISH", "INPUT_VERSION"]);
  });
  it("permissões: leitura por padrão; escrita só no job de Release", () => {
    expect(wf.permissions).toEqual({ contents: "read" });
    const withWrite = Object.entries(wf.jobs).filter(([, j]) => j.permissions?.contents === "write").map(([n]) => n);
    expect(withWrite).toEqual(["release"]);
    for (const [n, j] of Object.entries(wf.jobs)) if (n !== "release") expect(j.permissions, n).toBeUndefined();
  });
  it("toda ação usada fixa uma versão (nada de @main ou @master)", () => {
    const uses = steps.map((s) => s.uses).filter((u): u is string => !!u);
    expect(uses.length).toBeGreaterThan(5);
    for (const u of uses) expect(u, u).toMatch(/@(v\d+(\.\d+){0,2}|stable)$/);
  });
  it("todo job tem limite de tempo", () => {
    for (const [n, j] of Object.entries(wf.jobs)) expect(j["timeout-minutes"], n).toBeGreaterThan(0);
  });
  it("o token de escrita só aparece no job de Release", () => {
    for (const [n, j] of Object.entries(wf.jobs)) {
      const usesToken = j.steps.some((s) => JSON.stringify(s.env ?? {}).includes("github.token") || JSON.stringify(s.env ?? {}).includes("GITHUB_TOKEN"));
      expect(usesToken, n).toBe(n === "release");
    }
  });
});

describe("fluxo dos jobs", () => {
  it("a compilação depende do plano e usa a matriz que ele calculou", () => {
    expect(wf.jobs.build.needs).toBe("plan");
    expect(wf.jobs.build.strategy?.matrix).toBe("${{ fromJSON(needs.plan.outputs.matrix) }}");
    expect(wf.jobs.build["runs-on"]).toBe("${{ matrix.os }}");
  });
  it("uma plataforma que falha não cancela a outra", () => {
    expect(wf.jobs.build.strategy?.["fail-fast"]).toBe(false);
  });
  it("a Release só roda se pedida e depois de TODAS as compilações (sem sucesso parcial)", () => {
    expect(wf.jobs.release.needs).toEqual(["plan", "build"]);
    expect(wf.jobs.release.if).toBe("needs.plan.outputs.publish == 'true'");
    expect(wf.jobs.release.steps.some((s) => s.run?.includes("--draft"))).toBe(true); // sempre rascunho
  });
  it("a validação (plano) vem antes de gastar minutos de Windows e confere o manual", () => {
    expect(wf.jobs.plan["runs-on"]).toMatch(/^ubuntu/);
    expect(wf.jobs.plan.steps.some((s) => s.run?.includes("docs/status.ts"))).toBe(true);
  });
  it("a versão é estampada nos arquivos ANTES de compilar, e o resultado é reunido depois", () => {
    const idx = (frag: string) => wf.jobs.build.steps.findIndex((s) => s.run?.includes(frag));
    expect(idx("set-version.ts")).toBeGreaterThan(-1);
    expect(idx("set-version.ts")).toBeLessThan(idx("tauri build"));
    expect(idx("tauri build")).toBeLessThan(idx("collect.sh"));
  });
  it("os artefatos são nomeados por versão e plataforma e têm retenção curta", () => {
    const up = wf.jobs.build.steps.find((s) => s.uses?.startsWith("actions/upload-artifact"))!;
    expect(up.with?.name).toBe("ssh-remote-${{ needs.plan.outputs.version }}-${{ matrix.name }}");
    expect(up.with?.["if-no-files-found"]).toBe("error");
    expect(Number(up.with?.["retention-days"])).toBeLessThanOrEqual(30);
  });
  it("o job de Release baixa os mesmos artefatos que a compilação gera", () => {
    const down = wf.jobs.release.steps.find((s) => s.uses?.startsWith("actions/download-artifact"))!;
    expect(down.with?.pattern).toBe("ssh-remote-${{ needs.plan.outputs.version }}-*");
    expect(down.with?.["merge-multiple"]).toBe(true);
  });
  it("o Linux instala as bibliotecas do Tauri antes de compilar", () => {
    const deps = wf.jobs.build.steps.find((s) => s.run?.includes("libwebkit2gtk-4.1-dev"))!;
    expect(deps.if).toBe("runner.os == 'Linux'");
    // Pacotes exigidos pelo Tauri 2. O `file` já faltou num ensaio: sem ele o appimagetool falha com
    // "file command is missing but required" e o AppImage não é gerado.
    const installed = (deps.run ?? "").replace(/\\\n/g, " ").split(/\s+/);
    for (const pkg of ["libwebkit2gtk-4.1-dev", "build-essential", "file", "libxdo-dev", "libssl-dev", "libayatana-appindicator3-dev", "librsvg2-dev"]) {
      expect(installed, pkg).toContain(pkg);
    }
    expect(wf.jobs.build.steps.indexOf(deps)).toBeLessThan(wf.jobs.build.steps.findIndex((s) => s.run?.includes("tauri build")));
  });
});
