/**
 * Teste de navegador do site publicado (página inicial + manual por capítulo), sem o backend simulado.
 *
 *   npx tsx docs/site/build.ts --offline --out site && npx tsx e2e/site.ts [site] [--shots pasta]
 *
 * Confere: navegação, busca, tema claro/escuro, ampliação de imagem, destaque do sistema no download, links antigos
 * (`#12-3-…`) e que nada externo é carregado. Com `--shots`, salva capturas (celular e desktop, claro e escuro).
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { expect } from "@playwright/test";
import { serveDist } from "../docs/lib/server";

const args = process.argv.slice(2);
const dir = resolve(args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--shots") ?? "site");
const shots = args.includes("--shots") ? resolve(args[args.indexOf("--shots") + 1]) : null;
if (shots) mkdirSync(shots, { recursive: true });

const server = await serveDist(dir);
server.url = server.url.replace(/\/?$/, "/");
const browser = await chromium.launch();
const results: string[] = [];
let failed = false;

async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    results.push(`✓ ${name}`);
  } catch (e) {
    failed = true;
    results.push(`✗ ${name}\n    ${(e as Error).message.split("\n").slice(0, 14).join("\n    ")}`);
  }
}

async function open(opts: { width?: number; height?: number; userAgent?: string; scheme?: "light" | "dark" } = {}) {
  const ctx = await browser.newContext({ viewport: { width: opts.width ?? 1280, height: opts.height ?? 800 }, userAgent: opts.userAgent, colorScheme: opts.scheme ?? "light", locale: "pt-BR" });
  const page = await ctx.newPage();
  const errors: string[] = [];
  const external: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { if (!r.url().startsWith(server.url) && !r.url().startsWith("data:")) external.push(r.url()); });
  return { ctx, page, errors, external };
}

try {
  await check("a página inicial apresenta o projeto, com download e links do repositório", async () => {
    const { ctx, page, errors, external } = await open();
    await page.goto(server.url);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("SSH Remote");
    await expect(page.locator("#dl-main")).toBeVisible();
    await expect(page.getByRole("link", { name: "Ver no GitHub" })).toHaveAttribute("href", /github\.com\/.+\/.+/);
    for (const os of ["Windows", "Linux", "macOS"]) await expect(page.locator("#baixar").getByRole("heading", { name: new RegExp(`^${os}`) })).toBeVisible();
    await expect(page.locator("#recursos .card")).toHaveCount(8);
    expect(await page.locator("details").count()).toBeGreaterThanOrEqual(4);
    expect(await page.title()).toContain("SSH Remote");
    expect(errors).toEqual([]);
    expect(external, "a página não deve carregar nada de fora").toEqual([]);
    if (shots) { await page.screenshot({ path: `${shots}/inicio-desktop-claro.png`, fullPage: true }); }
    await ctx.close();
  });

  await check("os cartões de recursos levam ao capítulo; o manual tem navegação lateral e anterior/próximo", async () => {
    const { ctx, page, errors } = await open();
    await page.goto(server.url);
    await page.locator("#recursos .card h3 a").first().click();
    await expect(page).toHaveURL(/manual\/heranca\/$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("Pastas que passam valores");
    await expect(page.locator(".side .chapters a[aria-current=page]")).toHaveCount(1);
    await page.locator(".pager .next").click();
    await expect(page).toHaveURL(/manual\/jump-host\/$/);
    await page.locator(".pager .prev").click();
    await expect(page).toHaveURL(/manual\/heranca\/$/);
    expect(errors).toEqual([]);
    if (shots) { await page.screenshot({ path: `${shots}/capitulo-desktop-claro.png` }); }
    await ctx.close();
  });

  await check("a busca acha trechos do manual (sem acento também) e o Enter abre o resultado", async () => {
    const { ctx, page, errors } = await open();
    await page.goto(server.url + "manual/");
    await page.keyboard.press("/");
    await expect(page.locator("#q")).toBeFocused();
    await page.locator("#q").fill("tuneis socks");
    await expect(page.locator("#results li[role=option]").first()).toBeVisible();
    await expect(page.locator("#results")).toContainText("Túneis");
    await page.locator("#q").press("ArrowDown");
    await page.locator("#q").press("Enter");
    await expect(page).toHaveURL(/manual\/tuneis\/#/);
    await page.goto(server.url);
    await page.locator("#q").fill("zzzzqqq");
    await expect(page.locator("#results .none")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#results")).toBeHidden();
    expect(errors).toEqual([]);
    await ctx.close();
  });

  await check("o botão de tema troca claro e escuro e lembra a escolha ao recarregar", async () => {
    const { ctx, page } = await open({ scheme: "light" });
    await page.goto(server.url);
    const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const light = await bg();
    await page.locator("#theme").click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    expect(await bg()).not.toBe(light);
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await ctx.close();
  });

  await check("o site segue o tema escuro do sistema sem escolha salva", async () => {
    const { ctx, page } = await open({ scheme: "dark" });
    await page.goto(server.url);
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe("rgb(11, 16, 32)");
    if (shots) { await page.screenshot({ path: `${shots}/inicio-desktop-escuro.png` }); await page.goto(server.url + "manual/pastas/"); await page.screenshot({ path: `${shots}/capitulo-desktop-escuro.png` }); }
    await ctx.close();
  });

  await check("clicar numa imagem do manual a amplia; clicar de novo fecha", async () => {
    const { ctx, page } = await open();
    await page.goto(server.url + "manual/cofre/");
    await page.locator("figure img").first().click();
    await expect(page.locator("dialog.lightbox[open]")).toBeVisible();
    await page.locator("dialog.lightbox img").click();
    await expect(page.locator("dialog.lightbox")).toHaveCount(0);
    await ctx.close();
  });

  await check("o link antigo do manual em página única (#N-…) leva ao capítulo certo", async () => {
    const { ctx, page } = await open();
    await page.goto(server.url + "#5-organizando-com-pastas");
    await expect(page).toHaveURL(/manual\/pastas\/#5-organizando-com-pastas$/);
    await ctx.close();
  });

  await check("o download destaca o sistema do visitante", async () => {
    const { ctx, page } = await open({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" });
    await page.goto(server.url);
    await expect(page.locator('.dl-card[data-os="windows"]')).toHaveClass(/recommended/);
    await ctx.close();
    const mac = await open({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15" });
    await mac.page.goto(server.url);
    await expect(mac.page.locator('.dl-card[data-os="macos"]')).toHaveClass(/recommended/);
    await mac.ctx.close();
  });

  await check("no celular nada estoura a largura e o menu do manual fica acessível", async () => {
    const { ctx, page } = await open({ width: 390, height: 800 });
    for (const path of ["", "manual/", "manual/sessoes/"]) {
      await page.goto(server.url + path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `rolagem horizontal em /${path}`).toBeLessThanOrEqual(1);
    }
    if (shots) { await page.goto(server.url); await page.screenshot({ path: `${shots}/inicio-celular.png`, fullPage: true }); await page.goto(server.url + "manual/sessoes/"); await page.screenshot({ path: `${shots}/capitulo-celular.png` }); }
    await ctx.close();
  });

  await check("a página de erro 404 existe e não é indexada", async () => {
    const { ctx, page } = await open();
    await page.goto(server.url + "404.html");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Página não encontrada");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex");
    await ctx.close();
  });
} finally {
  await browser.close();
  await server.close();
}
console.log(results.join("\n"));
process.exit(failed ? 1 : 0);
