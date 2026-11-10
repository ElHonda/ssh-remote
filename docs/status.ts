/**
 * Diz se o manual versionado (e o embutido no app) está em dia com as fontes: compara a impressão
 * digital gravada na última geração com a atual. Sai com código 1 se estiver desatualizado.
 *   npx tsx docs/status.ts
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fingerprint } from "./lib/fingerprint";
import type { ManualManifest } from "../src/help/types";

const path = join(import.meta.dirname, "manual", "manifest.json");
if (!existsSync(path)) {
  console.error("✗ Manual sem manifesto: rode `mise run docs` para gerá-lo.");
  process.exit(1);
}
const m = JSON.parse(readFileSync(path, "utf8")) as ManualManifest;
const pkg = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")) as { version: string };
if (m.appVersion !== pkg.version) {
  console.error(`✗ O manual foi gerado para a versão ${m.appVersion}, mas o aplicativo está na ${pkg.version}.\n  Rode \`mise run docs\` e inclua docs/manual/ no commit.`);
  process.exit(1);
}
const now = fingerprint();
if (m.fingerprint !== now) {
  console.error("✗ O manual está DESATUALIZADO: a interface ou os capítulos mudaram desde a última geração.\n  Rode `mise run docs` e inclua docs/manual/ no commit.");
  process.exit(1);
}
console.log(`✓ Manual em dia com as fontes (versão ${m.appVersion}).`);
