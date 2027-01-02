import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/** Confere o site gerado: links e imagens internos existem, âncoras existem, todo <img> tem alt e toda página tem título e um só h1. */
export function checkSite(outDir: string): string[] {
  const problems: string[] = [];
  const pages: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".html")) pages.push(p);
    }
  };
  walk(outDir);

  const ids = new Map<string, Set<string>>();
  const idsOf = (file: string): Set<string> => {
    let s = ids.get(file);
    if (!s) {
      s = new Set([...readFileSync(file, "utf8").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
      ids.set(file, s);
    }
    return s;
  };

  for (const page of pages) {
    const rel = relative(outDir, page);
    const html = readFileSync(page, "utf8");
    if (!/<title>[^<]+<\/title>/.test(html)) problems.push(`${rel}: sem <title>`);
    if (!/<meta name="description" content="[^"]+"/.test(html)) problems.push(`${rel}: sem meta description`);
    const h1 = (html.match(/<h1[\s>]/g) ?? []).length;
    if (h1 !== 1) problems.push(`${rel}: ${h1} elementos <h1> (deve haver um)`);
    for (const m of html.matchAll(/<img\b[^>]*>/g)) if (!/\salt="/.test(m[0])) problems.push(`${rel}: imagem sem alt: ${m[0].slice(0, 80)}`);
    for (const m of html.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)) if (/<a\b[^>]*\starget="_blank"/.test(m[0]) && !/rel="[^"]*noopener/.test(m[0])) problems.push(`${rel}: target=_blank sem noopener`);
    if (rel === "404.html") continue; // usa caminhos absolutos do endereço público
    for (const m of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const ref = m[1];
      if (!ref || /^(https?:|mailto:|data:|javascript:|\/\/)/.test(ref)) continue;
      const [pathPart, hash] = ref.split("#");
      let target = pathPart ? resolve(dirname(page), pathPart.split("?")[0]) : page;
      if (pathPart && (pathPart.endsWith("/") || (existsSync(target) && statSync(target).isDirectory()))) target = join(target, "index.html");
      if (!existsSync(target)) {
        problems.push(`${rel}: aponta para ${ref}, que não existe`);
        continue;
      }
      if (hash && target.endsWith(".html") && !idsOf(target).has(hash)) problems.push(`${rel}: âncora #${hash} não existe em ${relative(outDir, target)}`);
    }
  }
  return problems;
}
