import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { IMPORT_TREE, labSeed } from "../lib/seeds";
import { answerPicker, openSession, ready, rowAction } from "../lib/actions";

type MockWindow = { __mock: { log(): { cmd: string }[] } };
const writes = (page: import("playwright").Page) => page.evaluate(() => (window as unknown as MockWindow).__mock.log().filter((e) => e.cmd === "session_write").length);

const chapter: Chapter = {
  id: "ajuda",
  title: "Ajuda e manual dentro do aplicativo",
  intro: `Este manual também está **dentro do aplicativo**, sempre à mão e **sem precisar de internet**. Ele acompanha a versão que você está usando: o que você lê aqui é o que o aplicativo faz.`,
  async run(m) {
    const page = await m.open(labSeed({ importTree: IMPORT_TREE }), { width: 1280, height: 900 });
    await ready(page);

    await page.getByRole("button", { name: "Ajuda" }).click();
    const menu = page.getByRole("menu", { name: "Ajuda" });
    await expect(menu).toBeVisible();
    await m.step(page, {
      title: "O menu Ajuda",
      text: `Clique no botão **?**, no canto direito da barra de ferramentas (ou aperte **F1**). O menu abre o manual, as dúvidas frequentes e a tela **Sobre**, com a versão do aplicativo.`,
      shot: "menu",
      crop: [page.locator(".toolbar"), menu],
      callouts: [
        { target: page.getByRole("button", { name: "Ajuda" }), label: "Botão **Ajuda** (atalho **F1**)." },
        { target: menu.getByRole("menuitem", { name: /Manual do usuário/ }), label: "Abre o **manual completo**." },
        { target: menu.getByRole("menuitem", { name: /Dúvidas frequentes/ }), label: "Vai direto às **dúvidas frequentes**." },
        { target: menu.getByRole("menuitem", { name: /Sobre/ }), label: "Mostra a **versão** do aplicativo." },
      ],
    });

    await menu.getByRole("menuitem", { name: /Manual do usuário/ }).click();
    const viewer = page.getByRole("dialog", { name: "Manual do usuário" });
    await expect(viewer).toBeVisible();
    await page.getByRole("navigation", { name: "Capítulos" }).getByRole("button", { name: /Dúvidas frequentes/ }).click();
    await expect(viewer.getByRole("heading", { name: /Dúvidas frequentes/ }).first()).toBeVisible();
    await m.step(page, {
      title: "O manual no aplicativo",
      text: `O manual abre **sobre a área de sessões**, sem fechar nada: os seus terminais continuam rodando por baixo. À esquerda ficam os **capítulos**; à direita, o texto com as mesmas imagens e legendas deste manual. Use **← →** no fim da página para ir ao capítulo anterior ou ao próximo.`,
      shot: "visualizador",
      callouts: [
        { target: page.getByRole("navigation", { name: "Capítulos" }), at: "tr", label: "Lista de **capítulos**: clique para ir a um deles." },
        { target: page.getByLabel("Buscar no manual"), label: "**Busca** em todo o manual." },
        { target: page.getByRole("button", { name: "Fechar o manual" }), label: "**Fecha** o manual (ou aperte **Esc**)." },
        { target: viewer.locator(".manual-body h2").first(), at: "tl", label: "O texto do capítulo escolhido." },
      ],
      notes: [{ kind: "dica", text: "Clique numa **imagem** para ampliá-la; clique de novo (ou aperte **Esc**) para voltar." }],
    });

    await page.getByLabel("Buscar no manual").fill("reconexao");
    const nav = page.getByRole("navigation", { name: "Capítulos" });
    await expect(nav.locator(".help-hits button").first()).toBeVisible();
    expect(await nav.locator(".help-hits button").count()).toBeGreaterThan(1);
    await m.step(page, {
      title: "Buscando no manual",
      text: `Digite uma palavra e a lista mostra **os trechos do manual** que a contêm, com um resumo de cada um. A busca ignora maiúsculas e **acentos** (\`reconexao\` acha *reconexão*) e, com várias palavras, mostra só o que contém **todas**. Clique num resultado para ir direto ao ponto.`,
      shot: "busca",
      crop: [page.locator(".help-head"), nav],
      callouts: [
        { target: page.locator(".help-search"), label: "Termo digitado." },
        { target: nav.locator(".help-hits button").first(), at: "tr", label: "Cada resultado mostra o **passo** e um trecho do texto." },
      ],
    });

    await nav.locator(".help-hits button").first().click();
    await expect(page.getByLabel("Buscar no manual")).toHaveValue("");
    await expect(nav.locator('button[aria-current="page"]')).toBeVisible();

    // Esc fecha o visualizador; as sessões por baixo não receberam nenhuma tecla enquanto ele esteve aberto.
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();

    await openSession(page, "web-01");
    const before = await writes(page);
    await page.keyboard.press("F1");
    await expect(viewer).toBeVisible();
    await page.keyboard.type("nao-deve-ir-ao-terminal");
    expect(await writes(page)).toBe(before);
    await page.keyboard.press("F1");
    await expect(viewer).toBeHidden();
    await expect(page.locator(".dv-tab", { hasText: "web-01" }).first()).toBeVisible();

    // Links contextuais: a tela de importação e os padrões de pasta levam ao capítulo certo.
    await page.getByTitle("Importar do mRemoteNG").click();
    await answerPicker(page, "/home/usuario/exportacao-mremoteng.xml");
    await page.getByRole("button", { name: "Continuar" }).click();
    await page.getByRole("button", { name: "Como funciona?" }).click();
    await expect(viewer).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Capítulos" }).locator('button[aria-current="page"]')).toContainText("Importando do mRemoteNG");
    await m.step(page, {
      title: "Ajuda no lugar certo",
      text: `Algumas telas têm um link de ajuda que abre o manual **já no capítulo certo**: **Como funciona?** na importação e **Saiba mais** nos padrões de uma pasta.`,
      shot: "contextual",
      callouts: [{ target: page.getByRole("navigation", { name: "Capítulos" }).locator('button[aria-current="page"]'), at: "tr", label: "O manual abriu direto no capítulo sobre importação." }],
    });
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Cancelar" }).click();

    await rowAction(page, "Produção", "Editar");
    await page.getByRole("button", { name: "Saiba mais" }).click();
    await expect(page.getByRole("navigation", { name: "Capítulos" }).locator('button[aria-current="page"]')).toContainText("Pastas que passam valores adiante");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Cancelar" }).click();

    await page.getByRole("button", { name: "Ajuda" }).click();
    await page.getByRole("menuitem", { name: /Sobre/ }).click();
    const about = page.getByRole("dialog", { name: "Sobre o SSH Remote" });
    await expect(about).toBeVisible();
    await expect(about).toContainText("Versão 0.1.0");
    await m.step(page, {
      title: "Sobre o aplicativo",
      text: `A tela **Sobre** mostra a **versão** do aplicativo e, se o manual foi escrito para outra versão, avisa qual. Informe a versão ao pedir suporte.`,
      shot: "sobre",
      crop: about,
      callouts: [{ target: about.getByText(/^Versão/), label: "Versão do aplicativo." }],
    });
  },
};
export default chapter;
