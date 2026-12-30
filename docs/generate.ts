/**
 * Gera o manual do usuário: executa os capítulos (cenários do Playwright contra o app real com o
 * backend simulado), salva as capturas e monta MANUAL.md, index.html e manual.pdf.
 *
 *   npx tsx docs/generate.ts [--only a,b] [--except a,b] [--assemble-only] [--scale 2] [--no-pdf] [--out docs/manual]
 *
 * `--only` regenera só esses capítulos e remonta o manual com os dados salvos dos demais.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { serveDist } from "./lib/server";
import { Manual, type RecordedChapter } from "./lib/manual";
import { appVersion, writeManual, writePdf } from "./lib/render";
import { fingerprint } from "./lib/fingerprint";
import type { ManualManifest } from "../src/help/types";
import { chapters } from "./chapters";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const list = (name: string) => opt(name)?.split(",").map((s) => s.trim()).filter(Boolean);
const only = list("--only");
const except = list("--except") ?? [];
/** Só remonta MANUAL.md, HTML, PDF e manifesto a partir dos dados salvos, sem rodar capítulos. */
const assembleOnly = args.includes("--assemble-only");
const scale = Number(opt("--scale") ?? 2);
const outDir = resolve(opt("--out") ?? join(import.meta.dirname, "manual"));
const dataDir = join(outDir, "data");
const dist = resolve(import.meta.dirname, "..", "dist");

if (!existsSync(join(dist, "index.html"))) {
  console.error("dist/ não existe: rode `npm run build` antes (a tarefa `mise run docs` já faz isso).");
  process.exit(2);
}
for (const id of [...(only ?? []), ...except]) {
  if (!chapters.some((c) => c.id === id)) {
    console.error(`capítulo desconhecido: ${id}. Disponíveis: ${chapters.map((c) => c.id).join(", ")}`);
    process.exit(2);
  }
}

/** SHA-256 do HTML e de todas as imagens: identifica o conteúdo que o PDF reproduz. */
function contentDigest(htmlPath: string, imgDir: string): string {
  const h = createHash("sha256").update(readFileSync(htmlPath));
  for (const f of readdirSync(imgDir).sort()) h.update(f).update(readFileSync(join(imgDir, f)));
  return h.digest("hex");
}

mkdirSync(dataDir, { recursive: true });
const server = await serveDist(dist);
const browser = await chromium.launch();
let failed = false;
try {
  for (const [i, chapter] of chapters.entries()) {
    const number = i + 1;
    if (assembleOnly || (only && !only.includes(chapter.id)) || except.includes(chapter.id)) continue;
    const t0 = Date.now();
    // Uma segunda tentativa cobre a oscilação ocasional de temporização (aconteceu 1 vez em 3 gerações completas); o log avisa.
    let m = new Manual({ browser, baseUrl: server.url, outDir, scale }, number, chapter.id);
    let error: Error | null = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await chapter.run(m);
        error = null;
        break;
      } catch (e) {
        error = e as Error;
        if (attempt === 1) {
          console.warn(`↻ capítulo ${number} (${chapter.id}) falhou; tentando de novo:\n  ${error.message.split("\n")[0]}`);
          m = new Manual({ browser, baseUrl: server.url, outDir, scale }, number, chapter.id);
        }
      }
    }
    if (error) {
      await m.diagnose(join(outDir, "_falha")).catch(() => undefined);
      console.error(`✗ capítulo ${number} (${chapter.id}) falhou:\n${error.message}`);
      failed = true;
      break;
    }
    const rec: RecordedChapter = { id: chapter.id, number, title: chapter.title, intro: chapter.intro, steps: m.steps };
    writeFileSync(join(dataDir, `${String(number).padStart(2, "0")}-${chapter.id}.json`), JSON.stringify(rec, null, 2));
    console.log(`✓ ${number}. ${chapter.title}  (${m.steps.length} passos, ${m.steps.filter((s) => s.image).length} imagens, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }
  if (!failed) {
    // Monta o manual com os dados salvos (inclui os capítulos que não foram regenerados).
    const all: RecordedChapter[] = readdirSync(dataDir).filter((f) => f.endsWith(".json")).sort()
      .map((f) => JSON.parse(readFileSync(join(dataDir, f), "utf8")) as RecordedChapter)
      .filter((c) => chapters.some((x) => x.id === c.id))
      .sort((a, b) => a.number - b.number);
    const html = writeManual(outDir, all);

    // O PDF embute a data de criação, então regravá-lo muda os bytes mesmo sem mudança de conteúdo.
    // Só refaz quando o conteúdo (HTML + imagens) mudou; senão o `git diff` fica limpo.
    const manifestPath = join(outDir, "manifest.json");
    const pdfPath = join(outDir, "manual.pdf");
    const previous = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, "utf8")) as ManualManifest) : null;
    const digest = contentDigest(html, join(outDir, "img"));
    const wantPdf = !args.includes("--no-pdf");
    const pdfCurrent = existsSync(pdfPath) && previous?.pdfSource === digest;
    if (wantPdf && !pdfCurrent) await writePdf(browser, html, pdfPath);
    // Com --no-pdf, mantém o registro do PDF anterior (que continua valendo até alguém regerá-lo).
    const pdfSource = wantPdf ? digest : previous?.pdfSource;
    const manifest: ManualManifest = { appVersion: appVersion(), fingerprint: fingerprint(), ...(pdfSource ? { pdfSource } : {}) };
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    console.log(`\nManual: ${outDir}/MANUAL.md, index.html${wantPdf ? (pdfCurrent ? ", manual.pdf (sem mudanças)" : ", manual.pdf") : ""}`);
  }
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
