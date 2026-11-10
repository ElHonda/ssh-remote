import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..", "..");

/** Arquivos cuja mudança pode alterar as capturas do manual. Testes e a saída do manual ficam de fora. */
const INPUTS = ["src", "docs/chapters", "docs/lib", "docs/mock", "docs/generate.ts", "index.html"];
const SKIP = (rel: string) => /\.test\.tsx?$/.test(rel) || rel.endsWith(".png");

function walk(path: string, out: string[]): void {
  const st = statSync(join(ROOT, path));
  if (st.isDirectory()) for (const f of readdirSync(join(ROOT, path)).sort()) walk(join(path, f), out);
  else if (!SKIP(path)) out.push(path);
}

/** Impressão digital (SHA-256) do conteúdo das fontes de entrada. Muda se algo que afeta o manual mudar. */
export function fingerprint(): string {
  const files: string[] = [];
  for (const p of INPUTS) walk(p, files);
  const h = createHash("sha256");
  for (const f of files.sort()) {
    h.update(relative(ROOT, join(ROOT, f)).replace(/\\/g, "/"));
    h.update("\0");
    h.update(readFileSync(join(ROOT, f)).toString("utf8").replace(/\r\n/g, "\n"));
    h.update("\0");
  }
  return h.digest("hex");
}
