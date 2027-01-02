import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { RecordedChapter } from "../../src/help/types";
import { buildSite } from "./build";
import { checkSite } from "./check";
import { fetchLatestRelease, groupDownloads, parseRelease, type ReleaseInfo } from "./release";
import { buildSearchIndex, plainText } from "./search-index";

/** PNG mínimo válido (1x1) com o tamanho que o cabeçalho declara. */
function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

const step = (title: string, image?: string) => ({ title, text: `Texto de **${title}** com [link](https://exemplo.org/).`, legend: image ? ["Um destaque"] : [], ...(image ? { image } : {}) });
/** Manual de mentira com os capítulos e as imagens que a página inicial cita. */
function fixture(root: string): string {
  const ids = ["heranca", "sessoes", "cofre", "arquivos-dois-paineis", "tuneis", "wsl", "importar", "temas", "criar-conexoes", "importar-ssh-config", "arquivos-sftp", "duvidas"];
  const images = ["09-padroes-da-pasta", "06-pasta-em-grade", "06-dividida", "02-cofre-aberto", "23-paineis", "26-lista", "29-shell", "11-previa", "28-escolher"];
  mkdirSync(join(root, "data"), { recursive: true });
  mkdirSync(join(root, "img"), { recursive: true });
  for (const f of images) writeFileSync(join(root, "img", `${f}.png`), png(1280, 800));
  ids.forEach((id, i) => {
    const steps = id === "duvidas" ? [step("Esqueci a senha mestra do cofre"), step("O aplicativo lembra o que eu digito? E as senhas?")] : [step(`Passo de ${id}`, "img/06-dividida.png")];
    const c: RecordedChapter = { id, number: i + 1, title: `Capítulo ${id}`, intro: `Introdução de **${id}**.`, steps };
    writeFileSync(join(root, "data", `${String(i + 1).padStart(2, "0")}-${id}.json`), JSON.stringify(c));
  });
  writeFileSync(join(root, "MANUAL.md"), "# manual\n");
  writeFileSync(join(root, "manual.pdf"), "%PDF-1.4\n");
  return root;
}

const tmp = mkdtempSync(join(tmpdir(), "sshr-site-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const release: ReleaseInfo = {
  tag: "v9.9.9",
  url: "https://github.com/o/r/releases/tag/v9.9.9",
  assets: [
    "SSH-Remote_9.9.9_x64-setup.exe", "SSH-Remote_9.9.9_x64_en-US.msi", "ssh-remote_9.9.9_windows_x64_portable.exe",
    "SSH-Remote_9.9.9_amd64.AppImage", "SSH-Remote_9.9.9_amd64.deb", "SSH-Remote-9.9.9-1.x86_64.rpm",
    "SSH-Remote_9.9.9_aarch64.dmg", "SSH-Remote_9.9.9_macos.app.zip", "SHA256SUMS-windows.txt", "SHA256SUMS-linux.txt", "outro.bin",
  ].map((name) => ({ name, url: `https://github.com/o/r/releases/download/v9.9.9/${name}`, size: 5_000_000 })),
};

describe("downloads da release", () => {
  it("separa os arquivos por sistema, na ordem de preferência, e ignora o que não é instalador", () => {
    const g = groupDownloads(release);
    expect(g.map((x) => x.os)).toEqual(["windows", "linux", "macos"]);
    expect(g[0].downloads.map((d) => d.asset.name)).toEqual(["SSH-Remote_9.9.9_x64-setup.exe", "SSH-Remote_9.9.9_x64_en-US.msi", "ssh-remote_9.9.9_windows_x64_portable.exe"]);
    expect(g[1].downloads.map((d) => d.label)).toEqual(["AppImage", "Debian e Ubuntu (.deb)", "Fedora e RHEL (.rpm)"]);
    expect(g[2].downloads.map((d) => d.asset.name)).toEqual(["SSH-Remote_9.9.9_aarch64.dmg", "SSH-Remote_9.9.9_macos.app.zip"]);
    expect(g[0].checksums?.name).toBe("SHA256SUMS-windows.txt");
    expect(g[2].checksums).toBeUndefined();
  });

  it("sem release, nenhum sistema tem download", () => {
    expect(groupDownloads(null).every((g) => g.downloads.length === 0)).toBe(true);
  });

  it("recusa rascunho e pré-lançamento e arquivos fora do https", () => {
    expect(parseRelease({ tag_name: "v1", html_url: "u", draft: true, assets: [] })).toBeNull();
    expect(parseRelease({ tag_name: "v1", html_url: "u", prerelease: true, assets: [] })).toBeNull();
    const r = parseRelease({ tag_name: "v1", html_url: "u", assets: [{ name: "a.deb", browser_download_url: "http://x/a.deb", size: 1 }, { name: "b.deb", browser_download_url: "https://x/b.deb", size: 1 }] });
    expect(r?.assets.map((a) => a.name)).toEqual(["b.deb"]);
  });

  it("falha na consulta vira null (a página cai no link das versões)", async () => {
    expect(await fetchLatestRelease("o/r", undefined, (async () => { throw new Error("sem rede"); }) as unknown as typeof fetch)).toBeNull();
    expect(await fetchLatestRelease("o/r", undefined, (async () => new Response("x", { status: 403 })) as unknown as typeof fetch)).toBeNull();
    const ok = await fetchLatestRelease("o/r", "tok", (async (_u: string, init: RequestInit) => {
      expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
      return new Response(JSON.stringify({ tag_name: "v2", html_url: "u", assets: [] }), { status: 200 });
    }) as unknown as typeof fetch);
    expect(ok?.tag).toBe("v2");
  });
});

describe("índice de busca", () => {
  it("tira a marcação e indexa introdução e passos", () => {
    expect(plainText("Clique em **Salvar** e veja [a ajuda](x) `agora`.")).toBe("Clique em Salvar e veja a ajuda agora.");
    const idx = buildSearchIndex([{ id: "a", number: 1, title: "A", intro: "Intro *a*", steps: [{ title: "P1", text: "**texto**", legend: ["L1"], notes: [{ kind: "dica", text: "nota" }] }] }]);
    expect(idx).toHaveLength(2);
    expect(idx[0]).toMatchObject({ i: "a", s: "", t: "Intro a" });
    expect(idx[1].t).toBe("texto L1 nota");
    expect(idx[1].a).toMatch(/^1-1-p1$/);
  });
});

describe("site gerado", () => {
  const manual = fixture(join(tmp, "manual"));
  const out = join(tmp, "site");
  const problems = buildSite({ manualDir: manual, outDir: out, siteUrl: "https://ex.github.io/r/", repo: "o/r", release });
  const read = (p: string) => readFileSync(join(out, p), "utf8");

  it("passa na conferência de links, imagens, títulos e âncoras", () => {
    expect(problems).toEqual([]);
  });

  it("a página inicial traz os downloads da última versão e os links do repositório", () => {
    const html = read("index.html");
    expect(html).toContain("https://github.com/o/r/releases/download/v9.9.9/SSH-Remote_9.9.9_x64-setup.exe");
    expect(html).toContain("v9.9.9");
    expect(html).toContain("https://github.com/o/r/issues");
    expect(html).toContain('property="og:image" content="https://ex.github.io/r/og.png"');
    expect(html).toContain('rel="canonical" href="https://ex.github.io/r/"');
  });

  it("sem release, os botões levam à página de versões", () => {
    const o2 = join(tmp, "site-sem-release");
    buildSite({ manualDir: manual, outDir: o2, siteUrl: "https://ex.github.io/r/", repo: "o/r", release: null });
    const html = readFileSync(join(o2, "index.html"), "utf8");
    expect(html).toContain("https://github.com/o/r/releases/latest");
    expect(html).not.toContain("releases/download");
  });

  it("cada capítulo vira uma página com um h1, navegação e imagens com tamanho e alt", () => {
    const html = read("manual/cofre/index.html");
    expect((html.match(/<h1[\s>]/g) ?? []).length).toBe(1);
    expect(html).toContain('aria-current="page"');
    expect(html).toMatch(/<img src="\.\.\/\.\.\/img\/06-dividida\.png" alt="Passo de cofre" width="1280" height="800"/);
    expect(html).toContain('class="pager"');
    // Títulos em ordem (h1 do capítulo, h2 dos passos): sem pular nível.
    expect(html).toMatch(/<h1 id="1?\d-[^"]+">/);
    expect(html).toMatch(/<h2 id="\d+-1-passo-de-cofre">/);
    expect(html).not.toMatch(/<h3[\s>]/);
  });

  it("gera busca, mapa do site e robots apontando para o endereço público", () => {
    expect(JSON.parse(read("search.json")).length).toBeGreaterThan(10);
    expect(read("sitemap.xml")).toContain("<loc>https://ex.github.io/r/manual/cofre/</loc>");
    expect(read("robots.txt")).toContain("Sitemap: https://ex.github.io/r/sitemap.xml");
  });

  it("a conferência acusa link quebrado, imagem sem alt e página sem título", () => {
    const bad = join(tmp, "site-ruim");
    mkdirSync(bad, { recursive: true });
    writeFileSync(join(bad, "index.html"), '<html><head></head><body><h1>a</h1><h1>b</h1><img src="x.png"><a href="nao-existe/">x</a><a href="#nada">y</a></body></html>');
    const p = checkSite(bad).join("\n");
    expect(p).toContain("sem <title>");
    expect(p).toContain("2 elementos <h1>");
    expect(p).toContain("imagem sem alt");
    expect(p).toContain("nao-existe/");
    expect(p).toContain("âncora #nada");
  });

  it("recusa um manual inexistente ou vazio, e uma imagem citada que não existe", () => {
    expect(() => buildSite({ manualDir: join(tmp, "nada"), outDir: join(tmp, "x"), siteUrl: "https://e/", repo: "o/r", release: null })).toThrow(/manual não encontrado/);
    const sem = fixture(join(tmp, "manual-sem-imagem"));
    rmSync(join(sem, "img", "28-escolher.png"));
    expect(() => buildSite({ manualDir: sem, outDir: join(tmp, "y"), siteUrl: "https://e/", repo: "o/r", release: null })).toThrow(/28-escolher\.png/);
  });
});
