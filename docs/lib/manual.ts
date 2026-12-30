import { readFileSync } from "node:fs";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Browser, Locator, Page } from "playwright";
import { expect } from "@playwright/test";
import type { Note, RecordedChapter, RecordedStep } from "../../src/help/types";

export type { RecordedChapter, RecordedStep };

const MOCK_JS = readFileSync(join(import.meta.dirname, "..", "mock", "tauri-mock.js"), "utf8");

/** Desliga animações e o cursor piscando: capturas idênticas a cada execução. */
const FREEZE_CSS = `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}`;

export interface Callout {
  /** Elemento destacado com um número na captura. */
  target: Locator;
  /** Texto da legenda (“Na imagem: 1. …”). */
  label: string;
  /** Onde o número fica. Padrão: ao lado esquerdo de campos largos e baixos; no canto superior esquerdo dos demais; embaixo de ícones pequenos. */
  at?: "tl" | "tr" | "bl" | "br" | "l";
}

export interface StepSpec {
  title: string;
  /** Markdown. */
  text: string;
  /** Nome-base da imagem (sem extensão, único no capítulo). Sem isto, o passo é só texto. */
  shot?: string;
  callouts?: Callout[];
  /** Mantém o mouse sobre este elemento durante a captura (ex.: para mostrar ações que só aparecem no hover). */
  hover?: Locator;
  /** Recorta a captura neste elemento, ou na caixa que envolve todos eles (padrão: a janela inteira). */
  crop?: Locator | Locator[];
  padding?: number;
  notes?: Note[];
}

export interface Chapter {
  id: string;
  title: string;
  intro: string;
  run(m: Manual): Promise<void>;
}

export interface ManualOptions {
  browser: Browser;
  baseUrl: string;
  /** Pasta de saída do manual (as imagens vão em `<outDir>/img`). */
  outDir: string;
  /** Fator de escala das capturas (2 = nítidas em telas de alta densidade). */
  scale: number;
}

export type Seed = Record<string, unknown>;

/** Cada capítulo recebe um `Manual` próprio, já posicionado no capítulo `number`. */
export class Manual {
  readonly steps: RecordedStep[] = [];
  private readonly used = new Set<string>();
  private readonly pages: Page[] = [];

  constructor(private readonly opts: ManualOptions, readonly chapterNumber: number, readonly chapterId: string) {
    mkdirSync(join(opts.outDir, "img"), { recursive: true });
  }

  /** Abre o app numa página nova com o backend simulado e o `seed` informado. */
  async open(seed: Seed = {}, viewport = { width: 1280, height: 800 }): Promise<Page> {
    const ctx = await this.opts.browser.newContext({ viewport, deviceScaleFactor: this.opts.scale, locale: "pt-BR", timezoneId: "America/Sao_Paulo", reducedMotion: "reduce" });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(`window.__MOCK_SEED__ = ${JSON.stringify(seed)};`);
    await page.addInitScript({ content: MOCK_JS });
    await page.goto(this.opts.baseUrl);
    await page.addStyleTag({ content: FREEZE_CSS });
    await page.waitForSelector(".sidebar");
    // Erros de JavaScript durante o cenário invalidam o manual: a tela documentada estaria quebrada.
    (page as Page & { __errors: string[] }).__errors = errors;
    this.pages.push(page);
    return page;
  }

  /** Depois de uma falha: guarda uma captura e o texto de cada página aberta, para ver o que o gerador viu (artefato do CI). */
  async diagnose(dir: string): Promise<void> {
    mkdirSync(dir, { recursive: true });
    for (const [i, page] of this.pages.entries()) {
      const base = join(dir, `cap${String(this.chapterNumber).padStart(2, "0")}-${this.chapterId}-${i}`);
      await page.screenshot({ path: `${base}.png`, timeout: 10_000 }).catch(() => undefined);
      const text = await page.locator("body").innerText({ timeout: 5_000 }).catch((e: Error) => `(sem texto: ${e.message})`);
      const html = await page.locator(".commander").first().innerHTML({ timeout: 5_000 }).catch(() => "");
      writeFileSync(`${base}.txt`, `${text}\n\n----- HTML do painel de arquivos -----\n${html}\n`);
    }
  }

  /** Registra um passo; com `shot`, captura a tela (com os destaques numerados). */
  async step(page: Page, spec: StepSpec): Promise<void> {
    const errors = (page as Page & { __errors?: string[] }).__errors ?? [];
    expect(errors, `erros de JavaScript antes do passo “${spec.title}”`).toEqual([]);
    const rec: RecordedStep = { title: spec.title, text: spec.text, notes: spec.notes, legend: (spec.callouts ?? []).map((c) => c.label) };
    if (spec.shot) {
      if (this.used.has(spec.shot)) throw new Error(`imagem duplicada no capítulo ${this.chapterId}: ${spec.shot}`);
      this.used.add(spec.shot);
      const file = `${String(this.chapterNumber).padStart(2, "0")}-${spec.shot}.png`;
      await this.capture(page, spec, join(this.opts.outDir, "img", file));
      rec.image = `img/${file}`;
    }
    this.steps.push(rec);
  }

  private async capture(page: Page, spec: StepSpec, path: string): Promise<void> {
    await page.mouse.move(0, 0); // sem hover residual, a não ser que o passo peça um com `hover`
    if (spec.hover) await spec.hover.first().hover();
    const boxes: { x: number; y: number; w: number; h: number; n: number; at: string }[] = [];
    for (const [i, c] of (spec.callouts ?? []).entries()) {
      await expect(c.target, `destaque ${i + 1} (“${c.label}”) precisa estar visível`).toBeVisible();
      const b = await c.target.first().boundingBox();
      if (!b) throw new Error(`destaque sem caixa: ${c.label}`);
      const wide = b.width > 150 && b.height < 80;
      boxes.push({ x: b.x, y: b.y, w: b.width, h: b.height, n: i + 1, at: c.at ?? (wide ? "l" : "tl") });
    }
    await page.evaluate((bs) => {
      document.querySelectorAll(".__callout").forEach((e) => e.remove());
      const vw = window.innerWidth, vh = window.innerHeight;
      for (const b of bs) {
        const small = b.w < 70 && b.h < 70;
        const pad = small ? 3 : 0;
        const L = b.x - pad, T = b.y - pad, W = b.w + pad * 2, H = b.h + pad * 2;
        const box = document.createElement("div");
        box.className = "__callout";
        box.style.cssText = `position:fixed;left:${L}px;top:${T}px;width:${W}px;height:${H}px;border:2px solid #f59e0b;border-radius:8px;box-sizing:border-box;background:rgba(245,158,11,.07);pointer-events:none;z-index:2147483647`;
        // O número fica sobre o canto do contorno (metade para fora), para não cobrir o conteúdo;
        // ícones pequenos levam o número embaixo. Nunca sai da janela.
        let cx = b.at.endsWith("r") ? L + W : L, cy = b.at.startsWith("b") ? T + H : T;
        if (b.at === "l") { cx = L - 14; cy = T + H / 2; }
        if (small) { cx = L + W / 2; cy = T + H + 14; }
        const bx = Math.min(Math.max(cx - 11, 2), vw - 24), by = Math.min(Math.max(cy - 11, 2), vh - 24);
        const badge = document.createElement("div");
        badge.textContent = String(b.n);
        badge.style.cssText = `position:fixed;left:${bx}px;top:${by}px;width:22px;height:22px;border-radius:50%;background:#f59e0b;color:#1f1300;font:700 12px/22px system-ui,sans-serif;text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.5);z-index:2147483647;pointer-events:none`;
        badge.className = "__callout";
        document.body.appendChild(box);
        document.body.appendChild(badge);
      }
    }, boxes);

    let clip: { x: number; y: number; width: number; height: number } | undefined;
    if (spec.crop) {
      const targets = Array.isArray(spec.crop) ? spec.crop : [spec.crop];
      const rects = [];
      for (const t of targets) {
        const r = await t.first().boundingBox();
        if (!r) throw new Error(`recorte sem caixa no passo “${spec.title}”`);
        rects.push(r);
      }
      const x0 = Math.min(...rects.map((r) => r.x)), y0 = Math.min(...rects.map((r) => r.y));
      const x1 = Math.max(...rects.map((r) => r.x + r.width)), y1 = Math.max(...rects.map((r) => r.y + r.height));
      const pad = spec.padding ?? 16;
      const vp = page.viewportSize()!;
      const x = Math.max(0, x0 - pad), y = Math.max(0, y0 - pad);
      // Folga extra embaixo: os números dos ícones pequenos ficam abaixo deles.
      clip = { x, y, width: Math.min(vp.width - x, x1 - x0 + pad * 2), height: Math.min(vp.height - y, y1 - y0 + pad * 2 + 14) };
    }
    await page.screenshot({ path, clip });
    await page.evaluate(() => document.querySelectorAll(".__callout").forEach((e) => e.remove()));
  }
}
