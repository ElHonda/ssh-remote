import { describe, expect, it } from "vitest";
import { renderHtml, renderMarkdown } from "./render";
import type { RecordedChapter } from "./manual";

const chapters: RecordedChapter[] = [
  {
    id: "um", number: 1, title: "Primeiro", intro: "Introdução do **primeiro**.",
    steps: [
      { title: "Com imagem", text: "Texto com `código`.", image: "img/01-a.png", legend: ["Botão **A**", "Campo B"], notes: [{ kind: "dica", text: "Uma dica." }, { kind: "atencao", text: "Cuidado." }] },
      { title: "Só texto", text: "| a | b |\n|---|---|\n| 1 | 2 |", legend: [] },
    ],
  },
  { id: "dois", number: 2, title: "Segundo & cia", intro: "Intro 2.", steps: [{ title: "Passo", text: "Texto.", legend: [] }] },
];

describe("renderMarkdown", () => {
  const md = renderMarkdown(chapters, "9.9.9");
  it("tem título, versão e sumário com todos os capítulos", () => {
    expect(md).toContain("# Manual do usuário — SSH Remote");
    expect(md).toContain("Versão 9.9.9");
    expect(md).toMatch(/1\. \[Primeiro\]\(#1-primeiro\)/);
    expect(md).toMatch(/2\. \[Segundo & cia\]\(#2-segundo-cia\)/);
  });
  it("numera capítulos e passos", () => {
    expect(md).toContain("## 1. Primeiro");
    expect(md).toContain("### 1.1 Com imagem");
    expect(md).toContain("### 1.2 Só texto");
    expect(md).toContain("## 2. Segundo & cia");
    expect(md).toContain("### 2.1 Passo");
  });
  it("inclui a imagem, a legenda numerada e as notas", () => {
    expect(md).toContain("![Com imagem](img/01-a.png)");
    expect(md).toContain("**Na imagem:**\n\n1. Botão **A**\n2. Campo B");
    expect(md).toContain("> **Dica:** Uma dica.");
    expect(md).toContain("> **Atenção:** Cuidado.");
  });
  it("passo sem imagem não gera legenda nem figura", () => {
    const only = renderMarkdown([chapters[1]], "1");
    expect(only).not.toContain("![");
    expect(only).not.toContain("Na imagem");
  });
  it("é determinístico e termina com uma única quebra de linha", () => {
    expect(renderMarkdown(chapters, "9.9.9")).toBe(md);
    expect(md.endsWith("\n")).toBe(true);
    expect(md.endsWith("\n\n")).toBe(false);
    expect(md).not.toMatch(/\n{3,}/);
  });
});

describe("renderHtml", () => {
  const html = renderHtml(chapters, "9.9.9");
  it("é um documento completo em português, com sumário ligado aos capítulos", () => {
    expect(html).toContain('<html lang="pt-BR">');
    expect(html).toContain('href="#1-primeiro"');
    expect(html).toContain('id="1-primeiro"');
    expect(html).toContain('id="2-segundo-cia"');
  });
  it("converte Markdown do texto (negrito, código, tabela)", () => {
    expect(html).toContain("<strong>primeiro</strong>");
    expect(html).toContain("<code>código</code>");
    expect(html).toContain("<table>");
  });
  it("mantém figura e legenda juntas e numera a legenda", () => {
    expect(html).toMatch(/<div class="shot"><figure><img src="img\/01-a\.png"[^>]*><\/figure><ol class="legend"><li><strong>A<\/strong>|<ol class="legend"><li>Botão <strong>A<\/strong>/);
    expect(html).toContain('class="note dica"');
    expect(html).toContain('class="note atencao"');
  });
  it("não deixa HTML bruto vazar dos títulos (escape de &, < e aspas)", () => {
    expect(html).toContain("Segundo &amp; cia");
    const nasty = renderHtml([{ id: "x", number: 1, title: "A <b>x</b>", intro: "", steps: [{ title: 'Diz "oi" & <tchau>', text: "t", image: "img/x.png", legend: [] }] }], "1");
    expect(nasty).not.toContain("<b>x</b>");
    expect(nasty).toContain("A &lt;b&gt;x&lt;/b&gt;");
    expect(nasty).toContain('alt="Diz &quot;oi&quot; &amp; &lt;tchau&gt;"');
  });
});
