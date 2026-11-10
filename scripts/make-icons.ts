/**
 * Gera todos os ícones do app (.ico do Windows, .icns do macOS, PNGs) a partir de
 * `src-tauri/icons/icon-source.svg`. Uso: `npm run icons`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const icons = join(import.meta.dirname, "..", "src-tauri", "icons");
const svg = readFileSync(join(icons, "icon-source.svg"), "utf8");
const png = join(icons, "icon-source.png");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
await page.screenshot({ path: png, omitBackground: true, clip: { x: 0, y: 0, width: 1024, height: 1024 } });
await browser.close();

execFileSync("npx", ["tauri", "icon", png, "-o", icons], { stdio: "inherit", shell: process.platform === "win32" });
// O app é só desktop: descarta as pastas de celular que o `tauri icon` também gera.
for (const d of ["android", "ios"]) rmSync(join(icons, d), { recursive: true, force: true });
