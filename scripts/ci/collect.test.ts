import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** Roda scripts/ci/collect.sh numa árvore de instaladores FALSA (os reais só existem no runner). */
const script = join(import.meta.dirname, "collect.sh");
const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

function sandbox(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "collect-"));
  dirs.push(root);
  mkdirSync(join(root, "scripts", "ci"), { recursive: true });
  cpSync(script, join(root, "scripts", "ci", "collect.sh"));
  for (const f of files) {
    const p = join(root, "src-tauri", "target", "release", f);
    mkdirSync(join(p, ".."), { recursive: true });
    writeFileSync(p, `conteudo de ${f}`);
  }
  return root;
}

const run = (root: string, ...args: string[]) =>
  spawnSync("bash", ["scripts/ci/collect.sh", ...args], { cwd: root, encoding: "utf8", env: { ...process.env, GITHUB_STEP_SUMMARY: join(root, "summary.md") } });

const WINDOWS = [
  "bundle/nsis/SSH Remote_1.2.3_x64-setup.exe",
  "bundle/msi/SSH Remote_1.2.3_x64_en-US.msi",
  "ssh-remote.exe",
];
const LINUX = [
  "bundle/deb/SSH Remote_1.2.3_amd64.deb",
  "bundle/rpm/SSH Remote-1.2.3-1.x86_64.rpm",
  "bundle/appimage/SSH Remote_1.2.3_amd64.AppImage",
];

describe.skipIf(process.platform === "win32")("collect.sh", () => {
  it("Windows: reúne o instalador NSIS, o MSI e o executável solto, sem espaços nos nomes", () => {
    const root = sandbox(WINDOWS);
    const r = run(root, "windows", "1.2.3");
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(root, "out")).sort()).toEqual([
      "SHA256SUMS-windows.txt",
      "SSH-Remote_1.2.3_x64-setup.exe",
      "SSH-Remote_1.2.3_x64_en-US.msi",
      "ssh-remote_1.2.3_windows_x64_portable.exe",
    ]);
  });

  it("Linux: reúne deb, rpm e AppImage, sem espaços nos nomes", () => {
    const root = sandbox(LINUX);
    const r = run(root, "linux", "1.2.3");
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(root, "out")).sort()).toEqual([
      "SHA256SUMS-linux.txt",
      "SSH-Remote-1.2.3-1.x86_64.rpm",
      "SSH-Remote_1.2.3_amd64.AppImage",
      "SSH-Remote_1.2.3_amd64.deb",
    ]);
  });

  it("os hashes conferem com os arquivos finais e a lista não inclui a si mesma", () => {
    const root = sandbox(LINUX);
    run(root, "linux", "1.2.3");
    const sums = readFileSync(join(root, "out", "SHA256SUMS-linux.txt"), "utf8");
    expect(sums).not.toContain("SHA256SUMS");
    expect(sums.trim().split("\n")).toHaveLength(3);
    const check = spawnSync("sha256sum", ["-c", "SHA256SUMS-linux.txt"], { cwd: join(root, "out"), encoding: "utf8" });
    expect(check.status, check.stdout + check.stderr).toBe(0);
  });

  it("os instaladores copiados têm o conteúdo original", () => {
    const root = sandbox(LINUX);
    run(root, "linux", "1.2.3");
    expect(readFileSync(join(root, "out", "SSH-Remote_1.2.3_amd64.deb"), "utf8")).toBe("conteudo de bundle/deb/SSH Remote_1.2.3_amd64.deb");
  });

  it("falta um instalador: falha em vez de publicar pela metade", () => {
    const semMsi = sandbox(WINDOWS.filter((f) => !f.endsWith(".msi")));
    expect(run(semMsi, "windows", "1.2.3").status).not.toBe(0);
    const semAppImage = sandbox(LINUX.filter((f) => !f.endsWith(".AppImage")));
    expect(run(semAppImage, "linux", "1.2.3").status).not.toBe(0);
  });

  it("plataforma desconhecida ou argumentos ausentes são recusados", () => {
    const root = sandbox(LINUX);
    expect(run(root, "macos", "1.2.3").status).toBe(2);
    expect(run(root, "linux").status).not.toBe(0);
    expect(run(root).status).not.toBe(0);
  });

  it("limpa uma pasta out/ antiga: sobras de uma execução anterior não entram", () => {
    const root = sandbox(LINUX);
    mkdirSync(join(root, "out"));
    writeFileSync(join(root, "out", "velho.exe"), "x");
    run(root, "linux", "1.2.3");
    expect(existsSync(join(root, "out", "velho.exe"))).toBe(false);
  });

  it("escreve o resumo do run (tabela de arquivos e tamanhos)", () => {
    const root = sandbox(WINDOWS);
    run(root, "windows", "1.2.3");
    const md = readFileSync(join(root, "summary.md"), "utf8");
    expect(md).toContain("### windows — 1.2.3");
    expect(md).toContain("| `SSH-Remote_1.2.3_x64-setup.exe` |");
  });
});
