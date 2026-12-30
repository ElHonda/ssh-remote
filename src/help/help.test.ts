import { describe, expect, it } from "vitest";
import { buildManual, findChapter, manualNote } from "./manual";
import { manual } from "./manualData";
import { chapterAnchor, chapterHtml, esc, slug, stepAnchor } from "./manualHtml";
import { fold, searchManual } from "./search";
import type { RecordedChapter } from "./types";

const ch = (number: number, id: string, title: string, steps: RecordedChapter["steps"], intro = "Introdução."): RecordedChapter => ({ id, number, title, intro, steps });

const sample: RecordedChapter[] = [
  ch(1, "cofre", "Cofre de senhas", [
    { title: "Criando o cofre", text: "Escolha a **senha mestra** do cofre.", legend: ["Campo da senha"], notes: [{ kind: "atencao", text: "Não há recuperação." }] },
    { title: "Desbloqueando", text: "A cada abertura o aplicativo pede a senha.", legend: [] },
  ]),
  ch(2, "reconexao", "Quedas e reconexão", [
    { title: "Conexão perdida", text: "Quando a conexão cai, aparece uma faixa.", legend: ["Botão Reconectar"] },
  ], "Redes falham."),
];

describe("fold", () => {
  it("tira acentos e maiúsculas", () => {
    expect(fold("Conexão Rápida É")).toBe("conexao rapida e");
    expect(fold("ÇÃÕ")).toBe("cao");
  });
});

describe("searchManual", () => {
  it("acha sem diferenciar acento nem caixa", () => {
    expect(searchManual(sample, "CONEXAO").map((h) => h.chapter.id)).toContain("reconexao");
    expect(searchManual(sample, "reconexão").length).toBeGreaterThan(0);
  });
  it("exige todos os termos (E)", () => {
    expect(searchManual(sample, "senha mestra").map((h) => h.title)).toEqual(["1.1 Criando o cofre"]);
    expect(searchManual(sample, "senha faixa")).toEqual([]);
  });
  it("busca também em legendas, notas e na introdução do capítulo", () => {
    expect(searchManual(sample, "recuperação")[0]?.title).toBe("1.1 Criando o cofre"); // só na nota
    expect(searchManual(sample, "Reconectar")[0]?.title).toBe("2.1 Conexão perdida"); // só na legenda
    const intro = searchManual(sample, "redes falham")[0];
    expect(intro.step).toBeNull();
    expect(intro.anchor).toBe(chapterAnchor(sample[1]));
  });
  it("resultados seguem a ordem do manual e têm âncoras que existem no HTML", () => {
    const hits = searchManual(sample, "senha");
    const order = hits.map((h) => `${h.chapter.number}.${(h.step ?? -1) + 1}`);
    expect(order).toEqual([...order].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
    for (const h of hits) expect(chapterHtml(h.chapter, (p) => p)).toContain(`id="${h.anchor}"`);
  });
  it("consulta vazia, curta ou só espaços não devolve nada", () => {
    for (const q of ["", "  ", "a", " b "]) expect(searchManual(sample, q), JSON.stringify(q)).toEqual([]);
  });
  it("respeita o limite", () => {
    expect(searchManual(sample, "a", 1).length).toBe(0); // termo curto
    const many = Array.from({ length: 10 }, (_, i) => ch(i + 1, `c${i}`, `Capítulo ${i}`, [{ title: "Passo", text: "texto comum", legend: [] }]));
    expect(searchManual(many, "texto", 3)).toHaveLength(3);
  });
  it("o trecho mostra o termo e não tem marcação Markdown", () => {
    const h = searchManual(sample, "mestra")[0];
    expect(h.snippet).toContain("senha mestra");
    expect(h.snippet).not.toMatch(/[*_`]/);
  });
  it("não lança com termos que seriam regex", () => {
    expect(() => searchManual(sample, "(.*[")).not.toThrow();
    expect(searchManual(sample, "(.*[")).toEqual([]);
  });
});

describe("buildManual", () => {
  const files = { "../a/02.json": sample[1], "../a/01.json": sample[0] };
  it("ordena os capítulos pelo número", () => {
    expect(buildManual(files, {}, {}).chapters.map((c) => c.number)).toEqual([1, 2]);
  });
  it("resolve imagens pelo nome do arquivo e devolve vazio para as que não existem", () => {
    const m = buildManual(files, { "../../docs/manual/img/01-a.png": "/assets/a-hash.png" }, {});
    expect(m.imageUrl("img/01-a.png")).toBe("/assets/a-hash.png");
    expect(m.imageUrl("img/nao-existe.png")).toBe("");
  });
  it("sem manifesto, fica nulo; com manifesto, é o primeiro", () => {
    expect(buildManual(files, {}, {}).manifest).toBeNull();
    expect(buildManual(files, {}, { x: { appVersion: "1.2.3", fingerprint: "f" } }).manifest?.appVersion).toBe("1.2.3");
  });
  it("manual vazio (ainda não gerado) não quebra", () => {
    const m = buildManual({}, {}, {});
    expect(m.chapters).toEqual([]);
    expect(findChapter(m, "cofre")).toBeUndefined();
  });
  it("findChapter acha pelo id", () => {
    expect(findChapter(buildManual(files, {}, {}), "reconexao")?.number).toBe(2);
    expect(findChapter(buildManual(files, {}, {}), undefined)).toBeUndefined();
  });
});

describe("chapterHtml", () => {
  const html = chapterHtml(sample[0], (p) => `/m/${p}`);
  it("tem as âncoras do capítulo e dos passos", () => {
    expect(html).toContain(`id="${chapterAnchor(sample[0])}"`);
    sample[0].steps.forEach((s, i) => expect(html).toContain(`id="${stepAnchor(sample[0], i, s)}"`));
  });
  it("converte Markdown, mostra legenda e notas", () => {
    expect(html).toContain("<strong>senha mestra</strong>");
    expect(html).toContain('class="note atencao"');
    expect(html).toContain("Atenção:");
  });
  it("usa a função de URL das imagens e escapa o atributo", () => {
    const withImg = ch(1, "x", "X", [{ title: 'Diz "oi"', text: "t", image: "img/a b.png", legend: ["L"] }]);
    const h = chapterHtml(withImg, (p) => `/m/${p}?x="1"`);
    expect(h).toContain('src="/m/img/a b.png?x=&quot;1&quot;"');
    expect(h).toContain('alt="Diz &quot;oi&quot;"');
  });
  it("esc e slug", () => {
    expect(esc(`<a href="x">&`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;");
    expect(slug("Servidores atrás de um bastião (jump host)")).toBe("servidores-atras-de-um-bastiao-jump-host");
  });
});

// O manual não é versionado: existe depois de `mise run docs` ou no workflow «Gerar o manual» (que roda estes testes).
describe.skipIf(manual.chapters.length === 0)("manual embutido no aplicativo (o de verdade, gerado por `mise run docs`)", () => {
  it("existe e tem capítulos numerados em sequência, com ids únicos", () => {
    expect(manual.chapters.length).toBeGreaterThan(5);
    expect(manual.chapters.map((c) => c.number)).toEqual(manual.chapters.map((_, i) => i + 1));
    const ids = manual.chapters.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  it("toda imagem referenciada existe (nenhuma imagem quebrada)", () => {
    const missing: string[] = [];
    for (const c of manual.chapters) for (const s of c.steps) if (s.image && !manual.imageUrl(s.image)) missing.push(`${c.id}: ${s.image}`);
    expect(missing).toEqual([]);
  });
  it("as âncoras de capítulos e passos são únicas no manual todo", () => {
    const anchors = manual.chapters.flatMap((c) => [chapterAnchor(c), ...c.steps.map((s, i) => stepAnchor(c, i, s))]);
    expect(new Set(anchors).size).toBe(anchors.length);
  });
  it("todo capítulo tem título, introdução e ao menos um passo com título e texto", () => {
    for (const c of manual.chapters) {
      expect(c.title.trim(), c.id).not.toBe("");
      expect(c.intro.trim(), c.id).not.toBe("");
      expect(c.steps.length, c.id).toBeGreaterThan(0);
      for (const s of c.steps) { expect(s.title.trim()).not.toBe(""); expect(s.text.trim()).not.toBe(""); }
    }
  });
  it("os capítulos que o app abre por link contextual existem", () => {
    for (const id of ["importar", "heranca", "duvidas"]) expect(findChapter(manual, id), id).toBeDefined();
  });
  it("o manifesto existe e a busca acha conteúdo real", () => {
    expect(manual.manifest?.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(searchManual(manual.chapters, "senha mestra").length).toBeGreaterThan(0);
  });
});

describe("manualNote (linha do «Sobre»)", () => {
  const withVersion = (v: string | null) => buildManual(
    Object.fromEntries(sample.map((c) => [`${c.id}.json`, c])), {},
    v ? { "manifest.json": { appVersion: v, fingerprint: "x", generatedAt: "2026-01-01" } as never } : {},
  );

  it("mesma versão: não repete a versão", () => {
    expect(manualNote(withVersion("0.0.5"), "0.0.5")).toBe("Manual embutido: 2 capítulos.");
  });

  it("versão diferente: informa para qual versão foi escrito e avisa das mudanças novas", () => {
    const n = manualNote(withVersion("0.1.0"), "0.0.5");
    expect(n).toContain("escrito para a versão 0.1.0");
    expect(n).toContain("podem não estar descritas");
  });

  it("sem manifesto: só a contagem; sem capítulos: avisa que não foi gerado", () => {
    expect(manualNote(withVersion(null), "0.0.5")).toBe("Manual embutido: 2 capítulos.");
    expect(manualNote(buildManual({}, {}, {}), "0.0.5")).toBe("O manual ainda não foi gerado.");
  });
});
