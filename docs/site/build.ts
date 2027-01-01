/**
 * Monta o site do projeto (página inicial + manual por capítulo) a partir do manual gerado.
 *
 *   npx tsx docs/site/build.ts [--manual docs/manual] [--out site] [--offline] [--check-only]
 *
 * Fonte dos textos: os mesmos capítulos do manual (`docs/manual/data/*.json`), sem duplicar conteúdo. A consulta da
 * última release acontece aqui (com `GITHUB_TOKEN`, se houver) e é gravada no HTML; `--offline` pula a consulta.
 * `--check-only` monta num diretório temporário só para conferir links, imagens e títulos (sem publicar nada).
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { RecordedChapter } from "../../src/help/types";
import { checkSite } from "./check";
import { HERO_IMAGE, renderChapter, renderLanding, renderManualIndex, renderNotFound, type SiteContext } from "./pages";
import { fetchLatestRelease, type ReleaseInfo } from "./release";
import { buildSearchIndex } from "./search-index";

const ROOT = resolve(import.meta.dirname, "..", "..");

/** Largura e altura de um PNG (lidas do cabeçalho IHDR). */
export function pngSize(file: string): { w: number; h: number } {
  const b = readFileSync(file);
  if (b.length < 24 || b.toString("latin1", 1, 4) !== "PNG") throw new Error(`não é um PNG: ${file}`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

export interface BuildOptions {
  manualDir: string;
  outDir: string;
  siteUrl: string;
  repo: string;
  release: ReleaseInfo | null;
}

/** Gera o site em `outDir` (apagando o que havia) e devolve a lista de problemas encontrados na conferência. */
export function buildSite(o: BuildOptions): string[] {
  const dataDir = join(o.manualDir, "data");
  const imgDir = join(o.manualDir, "img");
  if (!existsSync(dataDir)) throw new Error(`manual não encontrado em ${o.manualDir} (rode \`bash scripts/docs.sh\`)`);
  const chapters = readdirSync(dataDir).filter((f) => f.endsWith(".json")).sort()
    .map((f) => JSON.parse(readFileSync(join(dataDir, f), "utf8")) as RecordedChapter)
    .sort((a, b) => a.number - b.number);
  if (chapters.length === 0) throw new Error(`manual sem capítulos em ${dataDir}`);

  const imageSize: SiteContext["imageSize"] = {};
  for (const f of readdirSync(imgDir).filter((x) => x.endsWith(".png"))) imageSize[`img/${f}`] = pngSize(join(imgDir, f));
  const hasPdf = existsSync(join(o.manualDir, "manual.pdf"));
  const ctx: SiteContext = { siteUrl: o.siteUrl, repo: o.repo, chapters, release: o.release, imageSize, hasPdf };

  rmSync(o.outDir, { recursive: true, force: true });
  mkdirSync(join(o.outDir, "manual"), { recursive: true });
  const put = (rel: string, content: string) => {
    mkdirSync(join(o.outDir, rel, ".."), { recursive: true });
    writeFileSync(join(o.outDir, rel), content);
  };

  put("index.html", renderLanding(ctx));
  put("manual/index.html", renderManualIndex(ctx));
  for (const c of chapters) put(`manual/${c.id}/index.html`, renderChapter(ctx, c));
  put("404.html", renderNotFound(ctx));
  put("search.json", JSON.stringify(buildSearchIndex(chapters)));

  const urls = ["", "manual/", ...chapters.map((c) => `manual/${c.id}/`)];
  put("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${o.siteUrl}${u}</loc></url>`).join("\n")}\n</urlset>\n`);
  put("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${o.siteUrl}sitemap.xml\n`);

  // Ativos estáticos, imagens do manual e arquivos para baixar (PDF e Markdown).
  cpSync(join(import.meta.dirname, "assets"), join(o.outDir, "assets"), { recursive: true });
  cpSync(imgDir, join(o.outDir, "img"), { recursive: true });
  for (const f of ["manual.pdf", "MANUAL.md"]) if (existsSync(join(o.manualDir, f))) cpSync(join(o.manualDir, f), join(o.outDir, f));
  cpSync(join(ROOT, "src-tauri", "icons", "64x64.png"), join(o.outDir, "favicon.png"));
  cpSync(join(ROOT, "src-tauri", "icons", "128x128.png"), join(o.outDir, "apple-touch-icon.png"));
  cpSync(join(o.manualDir, HERO_IMAGE), join(o.outDir, "og.png"));
  put(".nojekyll", "");

  return checkSite(o.outDir);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const repo = process.env.GITHUB_REPOSITORY ?? "ElHonda/ssh-remote";
  const [owner, name] = repo.split("/");
  const siteUrl = (process.env.SITE_URL ?? `https://${owner.toLowerCase()}.github.io/${name}/`).replace(/\/?$/, "/");
  const checkOnly = args.includes("--check-only");
  const outDir = checkOnly ? mkdtempSync(join(tmpdir(), "sshr-site-")) : resolve(opt("--out") ?? join(ROOT, "site"));
  const release = args.includes("--offline") || checkOnly ? null : await fetchLatestRelease(repo, process.env.GITHUB_TOKEN);
  if (!args.includes("--offline") && !checkOnly && !release) console.warn("aviso: não consegui consultar a última release; os botões de download apontam para a página de versões");
  const problems = buildSite({ manualDir: resolve(opt("--manual") ?? join(ROOT, "docs", "manual")), outDir, siteUrl, repo, release });
  if (checkOnly) rmSync(outDir, { recursive: true, force: true });
  if (problems.length) {
    console.error(`✗ site com ${problems.length} problema(s):\n${problems.slice(0, 40).map((p) => `  - ${p}`).join("\n")}`);
    process.exit(1);
  }
  console.log(checkOnly ? "✓ site conferido (links, imagens, títulos)" : `✓ site gerado em ${outDir}${release ? ` (última versão: ${release.tag})` : ""}`);
}
