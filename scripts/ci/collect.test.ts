import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** Roda scripts/ci/collect.sh numa árvore de instaladores FALSA (os reais só existem no runner). */
const script = join(import.meta.dirname, "collect.sh");
const dirs: string[] = [];
const hasZip = spawnSync("bash", ["-c", "command -v zip"]).status === 0;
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
const MACOS = [
  "bundle/dmg/SSH Remote_1.2.3_aarch64.dmg",
];

/** Cria um .app mínimo (pasta) para o collect zipar no macOS. */
function sandboxMacosWithApp(): string {
  const root = sandbox(MACOS);
  const app = join(root, "src-tauri", "target", "release", "bundle", "macos", "SSH Remote.app");
  mkdirSync(join(app, "Contents"), { recursive: true });
  writeFileSync(join(app, "Contents", "Info.plist"), "<plist></plist>");
  return root;
}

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

  // Sem `zip` o teste é pulado (ex.: o sandbox de desenvolvimento), mas no CI ele é obrigatório: lá o `zip` tem de existir.
  it.skipIf(!hasZip && !process.env.CI)("macOS: reúne o .dmg e o .app zipado, sem espaços nos nomes", () => {
    const root = sandboxMacosWithApp();
    const r = run(root, "macos", "1.2.3");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(readdirSync(join(root, "out")).sort()).toEqual([
      "SHA256SUMS-macos.txt",
      "SSH-Remote_1.2.3_aarch64.dmg",
      "SSH-Remote_1.2.3_macos.app.zip",
    ]);
  });

  it("macOS sem o comando zip falha com uma mensagem clara, antes de publicar pela metade", () => {
    // PATH com tudo o que o script usa, menos o zip
    const bin = mkdtempSync(join(tmpdir(), "collect-bin-"));
    dirs.push(bin);
    for (const dir of ["/usr/bin", "/bin"]) {
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) {
        if (name === "zip") continue;
        try { symlinkSync(join(dir, name), join(bin, name)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; } // /bin pode ser link para /usr/bin
      }
    }
    const root = sandboxMacosWithApp();
    const r = spawnSync("/bin/bash", ["scripts/ci/collect.sh", "macos", "1.2.3"], {
      cwd: root, encoding: "utf8", env: { ...process.env, PATH: bin, GITHUB_STEP_SUMMARY: join(root, "summary.md") },
    });
    expect(r.status).toBe(3);
    expect(r.stderr).toContain("o comando zip é necessário");
  });

  it("macOS sem .dmg falha em vez de publicar pela metade", () => {
    const root = sandbox([]);
    mkdirSync(join(root, "src-tauri", "target", "release", "bundle", "dmg"), { recursive: true });
    expect(run(root, "macos", "1.2.3").status).not.toBe(0);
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
    expect(run(root, "osx", "1.2.3").status).toBe(2);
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
