/**
 * Define a versão do app em package.json, src-tauri/tauri.conf.json e src-tauri/Cargo.toml.
 *   npx tsx scripts/set-version.ts 1.2.3     (ou `npm run version:set -- 1.2.3`)
 * O workflow de compilação usa isto para estampar a versão informada no instalador.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyVersion, normalizeVersion } from "./lib/version";

const root = join(import.meta.dirname, "..");
const paths = {
  packageJson: join(root, "package.json"),
  tauriConf: join(root, "src-tauri", "tauri.conf.json"),
  cargoToml: join(root, "src-tauri", "Cargo.toml"),
};

const raw = process.argv[2];
if (!raw) {
  console.error("uso: npx tsx scripts/set-version.ts <X.Y.Z>");
  process.exit(2);
}
try {
  const version = normalizeVersion(raw);
  const out = applyVersion(
    { packageJson: readFileSync(paths.packageJson, "utf8"), tauriConf: readFileSync(paths.tauriConf, "utf8"), cargoToml: readFileSync(paths.cargoToml, "utf8") },
    version,
  );
  for (const k of Object.keys(paths) as (keyof typeof paths)[]) writeFileSync(paths[k], out[k]);
  console.log(`versão ${version} aplicada em package.json, tauri.conf.json e Cargo.toml`);
} catch (e) {
  console.error(`erro: ${(e as Error).message}`);
  process.exit(1);
}
