import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser } from "playwright";
import { NOTE_LABEL as LABEL, chapterAnchor, chapterHtml, esc } from "../../src/help/manualHtml";
import type { RecordedChapter } from "../../src/help/types";

export { chapterAnchor, stepAnchor } from "../../src/help/manualHtml";

const title = "Manual do usuário — SSH Remote";

export function renderMarkdown(chapters: RecordedChapter[], version: string): string {
  const out: string[] = [];
  out.push(`# ${title}`, "", `Versão ${version}. Este manual é gerado automaticamente (\`mise run docs\`): não edite este arquivo, edite os capítulos em \`docs/chapters/\`.`, "");
  out.push("## Sumário", "");
  for (const c of chapters) out.push(`${c.number}. [${c.title}](#${chapterAnchor(c)})`);
  out.push("");
  for (const c of chapters) {
    out.push(`## ${c.number}. ${c.title}`, "", c.intro.trim(), "");
    c.steps.forEach((s, i) => {
      out.push(`### ${c.number}.${i + 1} ${s.title}`, "", s.text.trim(), "");
      if (s.image) out.push(`![${s.title}](${s.image})`, "");
      if (s.legend.length) {
        out.push("**Na imagem:**", "", ...s.legend.map((l, n) => `${n + 1}. ${l}`), "");
      }
      for (const n of s.notes ?? []) out.push(`> **${LABEL[n.kind]}:** ${n.text}`, "");
    });
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

const CSS = `
:root{--fg:#1f2937;--muted:#6b7280;--line:#e5e7eb;--accent:#2563eb;--tip:#ecfdf5;--tipb:#10b981;--warn:#fffbeb;--warnb:#f59e0b}
*{box-sizing:border-box}
body{font:16px/1.65 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg);margin:0;background:#fff}
.page{max-width:860px;margin:0 auto;padding:40px 24px 80px}
h1{font-size:2rem;margin:0 0 4px}
.version{color:var(--muted);margin:0 0 32px}
h2{font-size:1.5rem;margin:56px 0 8px;padding-top:24px;border-top:2px solid var(--line)}
h3{font-size:1.15rem;margin:32px 0 6px}
nav.toc{background:#f9fafb;border:1px solid var(--line);border-radius:10px;padding:16px 24px;margin-bottom:24px}
nav.toc ol{margin:6px 0 0;padding-left:20px}
nav.toc a{color:var(--accent);text-decoration:none}
figure{margin:16px 0}
figure img{max-width:100%;height:auto;border:1px solid var(--line);border-radius:10px;box-shadow:0 2px 10px rgba(0,0,0,.08)}
.shot{margin:8px 0}
.legend{margin:8px 0 0;padding-left:0;list-style:none;counter-reset:n;display:grid;gap:4px}
.legend li{counter-increment:n;position:relative;padding-left:32px;font-size:.95rem;line-height:1.5}
.legend li::before{content:counter(n);position:absolute;left:0;top:1px;width:22px;height:22px;border-radius:50%;background:#f59e0b;color:#1f1300;font-weight:700;font-size:12px;line-height:22px;text-align:center}
.note{border-left:4px solid;border-radius:6px;padding:8px 14px;margin:14px 0}
.note.dica{background:var(--tip);border-color:var(--tipb)}
.note.atencao{background:var(--warn);border-color:var(--warnb)}
table{border-collapse:collapse;margin:12px 0;width:100%}
th,td{border:1px solid var(--line);padding:6px 10px;text-align:left;vertical-align:top}
th{background:#f9fafb}
code,kbd{font:.9em ui-monospace,Menlo,Consolas,monospace;background:#f3f4f6;border:1px solid var(--line);border-radius:4px;padding:1px 5px}
@media print{.page{padding:0}h2{break-before:page;border-top:0}figure,.note,.legend,.shot{break-inside:avoid}nav.toc{break-after:page}a{color:inherit}}
`;

export function renderHtml(chapters: RecordedChapter[], version: string): string {
  const parts: string[] = [];
  parts.push(`<h1>${title}</h1><p class="version">Versão ${version}</p>`);
  parts.push(`<nav class="toc"><strong>Sumário</strong><ol>${chapters.map((c) => `<li><a href="#${chapterAnchor(c)}">${esc(c.title)}</a></li>`).join("")}</ol></nav>`);
  // As imagens do HTML estático são relativas à pasta do manual (`img/…`).
  for (const c of chapters) parts.push(chapterHtml(c, (p) => p));
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${CSS}</style></head><body><div class="page">${parts.join("\n")}</div></body></html>`;
}

export function appVersion(): string {
  return (JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "package.json"), "utf8")) as { version: string }).version;
}

export function writeManual(outDir: string, chapters: RecordedChapter[]): string {
  const version = appVersion();
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "MANUAL.md"), renderMarkdown(chapters, version));
  const htmlPath = join(outDir, "index.html");
  writeFileSync(htmlPath, renderHtml(chapters, version));
  return htmlPath;
}

export async function writePdf(browser: Browser, htmlPath: string, pdfPath: string): Promise<void> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`file://${htmlPath}`);
  await page.waitForLoadState("networkidle");
  await page.pdf({ path: pdfPath, format: "A4", margin: { top: "18mm", bottom: "18mm", left: "16mm", right: "16mm" }, printBackground: true });
  await ctx.close();
}
