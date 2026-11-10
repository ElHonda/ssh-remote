import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyVersion, isValidVersion, normalizeVersion, type VersionedFiles } from "./version";

const root = join(import.meta.dirname, "..", "..");
const real = (): VersionedFiles => ({
  packageJson: readFileSync(join(root, "package.json"), "utf8"),
  tauriConf: readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"),
  cargoToml: readFileSync(join(root, "src-tauri", "Cargo.toml"), "utf8"),
});

describe("normalizeVersion", () => {
  it("tira espaços e o v inicial", () => {
    expect(normalizeVersion("v1.2.3")).toBe("1.2.3");
    expect(normalizeVersion("V1.2.3")).toBe("1.2.3");
    expect(normalizeVersion("  1.2.3 \n")).toBe("1.2.3");
    expect(normalizeVersion(" v0.1.0 ")).toBe("0.1.0");
  });
  it("não mexe no que não é um v de versão", () => {
    expect(normalizeVersion("vx")).toBe("vx");
    expect(normalizeVersion("version")).toBe("version");
    expect(normalizeVersion("")).toBe("");
  });
});

describe("isValidVersion", () => {
  it.each(["0.0.0", "0.1.0", "1.2.3", "10.20.30", "65535.65535.65535"])("aceita %s", (v) => expect(isValidVersion(v)).toBe(true));
  it.each([
    "", "1", "1.2", "1.2.3.4", "01.2.3", "1.02.3", "1.2.03", "1.2.3-rc.1", "1.2.3+build", "a.b.c", "1.2.x",
    "65536.0.0", "0.65536.0", "0.0.65536", " 1.2.3", "1.2.3 ", "-1.2.3", "1..3", "1.2.3\n", "v1.2.3",
  ])("recusa %j", (v) => expect(isValidVersion(v)).toBe(false));
});

describe("applyVersion nos arquivos reais do projeto", () => {
  it("troca a versão nos três arquivos e em mais nada", () => {
    const before = real();
    const after = applyVersion(before, "9.8.7");
    expect(JSON.parse(after.packageJson)).toEqual({ ...JSON.parse(before.packageJson), version: "9.8.7" });
    expect(JSON.parse(after.tauriConf)).toEqual({ ...JSON.parse(before.tauriConf), version: "9.8.7" });
    // Cargo.toml: exatamente uma linha muda (a do [package]); as dependências ficam como estão.
    const a = before.cargoToml.split("\n");
    const b = after.cargoToml.split("\n");
    expect(b).toHaveLength(a.length);
    const changed = a.map((l, i) => [l, b[i]]).filter(([x, y]) => x !== y);
    expect(changed).toEqual([[expect.stringMatching(/^version = "/), 'version = "9.8.7"']]);
  });
  it("aplicar a versão que já existe não reformata nada (sem ruído no git diff)", () => {
    const before = real();
    const current = (JSON.parse(before.packageJson) as { version: string }).version;
    expect(applyVersion(before, current)).toEqual(before);
  });
  it("é idempotente e a última versão aplicada vence", () => {
    const once = applyVersion(real(), "1.2.3");
    expect(applyVersion(once, "1.2.3")).toEqual(once);
    expect(applyVersion(once, "4.5.6").cargoToml).toContain('version = "4.5.6"');
    expect(applyVersion(once, "4.5.6").cargoToml).not.toContain("1.2.3");
  });
  it("as versões dos três arquivos ficam iguais", () => {
    const f = applyVersion(real(), "3.2.1");
    expect(JSON.parse(f.packageJson).version).toBe("3.2.1");
    expect(JSON.parse(f.tauriConf).version).toBe("3.2.1");
    expect(/^version = "(.+)"$/m.exec(f.cargoToml)?.[1]).toBe("3.2.1");
  });
});

describe("applyVersion: casos de borda do Cargo.toml", () => {
  const files = (cargoToml: string): VersionedFiles => ({ packageJson: '{"version":"0.1.0"}', tauriConf: '{"version":"0.1.0"}', cargoToml });

  it("acha a versão mesmo com colchetes antes dela (authors = [...])", () => {
    const toml = `[package]\nname = "x"\nauthors = ["a", "b"]\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\nserde = { version = "1" }\ntokio = "1"\n`;
    const out = applyVersion(files(toml), "2.0.0").cargoToml;
    expect(out).toContain('version = "2.0.0"');
    expect(out).toContain('serde = { version = "1" }');
  });
  it("não confunde com a versão de uma dependência em tabela própria", () => {
    const toml = `[package]\nname = "x"\nversion = "0.1.0"\n\n[dependencies.serde]\nversion = "1.0"\n\n[build-dependencies]\ntauri-build = { version = "2" }\n`;
    const out = applyVersion(files(toml), "7.7.7").cargoToml;
    expect(out).toContain('[package]\nname = "x"\nversion = "7.7.7"');
    expect(out).toContain('[dependencies.serde]\nversion = "1.0"');
    expect(out).toContain('tauri-build = { version = "2" }');
  });
  it("preserva quebras de linha CRLF", () => {
    const toml = `[package]\r\nname = "x"\r\nversion = "0.1.0"\r\n\r\n[dependencies]\r\na = "1"\r\n`;
    const out = applyVersion(files(toml), "1.0.0").cargoToml;
    expect(out).toBe(`[package]\r\nname = "x"\r\nversion = "1.0.0"\r\n\r\n[dependencies]\r\na = "1"\r\n`);
  });
  it("[package] como última seção do arquivo", () => {
    expect(applyVersion(files(`[package]\nname = "x"\nversion = "0.1.0"`), "1.1.1").cargoToml).toBe(`[package]\nname = "x"\nversion = "1.1.1"`);
  });
  it("falha com mensagem clara quando não há versão no [package]", () => {
    expect(() => applyVersion(files(`[package]\nname = "x"\nversion.workspace = true\n\n[dependencies]\na = { version = "1" }\n`), "1.0.0")).toThrow(/version do \[package\]/);
    expect(() => applyVersion(files(`[dependencies]\na = "1"\n`), "1.0.0")).toThrow(/\[package\]/);
  });
});

describe("applyVersion: entradas inválidas", () => {
  const ok: VersionedFiles = { packageJson: '{"version":"0.1.0"}', tauriConf: '{"version":"0.1.0"}', cargoToml: '[package]\nversion = "0.1.0"\n' };
  it("recusa versão inválida sem alterar nada", () => {
    for (const v of ["1.2", "v1.2.3", "1.2.3-rc.1", "", "70000.0.0"]) expect(() => applyVersion(ok, v), v).toThrow(/versão inválida/);
  });
  it("recusa JSON sem o campo version", () => {
    expect(() => applyVersion({ ...ok, packageJson: '{"name":"x"}' }, "1.0.0")).toThrow(/package\.json.*version/);
    expect(() => applyVersion({ ...ok, tauriConf: '{"productName":"x"}' }, "1.0.0")).toThrow(/tauri\.conf\.json/);
  });
  it("recusa JSON inválido", () => {
    expect(() => applyVersion({ ...ok, packageJson: "{nao e json" }, "1.0.0")).toThrow();
  });
});
