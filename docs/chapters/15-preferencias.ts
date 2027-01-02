import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "preferencias",
  title: "Tema, cores do terminal e preferências",
  intro: `Deixe o aplicativo com a sua cara: **tema da interface** (claro ou escuro), **esquema e fonte do terminal** (independentes do tema) e o aviso ao fechar sessões. As mudanças valem **na hora**, inclusive para as sessões abertas, e ficam guardadas para a próxima vez.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);

    const toggle = page.getByRole("button", { name: "Alternar tema" });
    await page.getByRole("button", { name: "Alternar tema" }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
    await openSession(page, "web-01");
    await m.step(page, {
      title: "Alternando entre tema claro e escuro",
      text: `O botão **Alternar tema** (o sol ou a lua, na barra de ferramentas) troca o **tema da interface** entre **escuro** e **claro** com um clique. O terminal só acompanha se o esquema estiver em **Automático**; um esquema fixo (Nord, Dracula…) continua independente.`,
      shot: "tema-claro",
      callouts: [
        { target: toggle, at: "bl", label: "**Alternar tema**: claro ⇄ escuro." },
        { target: page.locator(".dv-tab", { hasText: "web-01" }).first(), label: "O terminal já usa o esquema claro." },
      ],
    });
    await toggle.click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("dark");

    await page.getByRole("button", { name: "Preferências" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    await expect(prefs).toBeVisible();
    await m.step(page, {
      title: "A janela de Preferências",
      text: `Clique em **Preferências** (a engrenagem) para ajustar o aplicativo. As opções ficam em **abas** na lateral: **Aparência**, **Terminal**, **Assistente de comandos**, **Logs das sessões**, **Sincronização** e **Segurança**. Não há botão de salvar: cada mudança vale **imediatamente** e é gravada sozinha.`,
      shot: "preferencias",
      crop: prefs,
      callouts: [
        { target: prefs.getByRole("radiogroup", { name: "Tema da interface" }), at: "tl", label: "**Tema da interface**: SSH Remote, Dracula, Nord… ou **Sistema** (acompanha o computador). Veja o capítulo *Temas*." },
        { target: prefs.getByLabel("Esquema de cores"), at: "tl", label: "**Esquema de cores** do terminal (independente do tema)." },
        { target: prefs.getByLabel("Família da fonte"), at: "tl", label: "**Família** e tamanho da fonte do terminal." },
        { target: prefs.getByRole("tablist"), at: "tr", label: "As **abas** das Preferências: Terminal (mouse e aviso ao fechar), Assistente, Logs, Sincronização e **Segurança** (senha mestra)." },
      ],
      notes: [{ kind: "dica", text: "Escolheu **Não perguntar novamente** ao fechar uma aba e mudou de ideia? O aviso volta na aba **Terminal** (opção *Perguntar antes de fechar uma sessão ativa*)." }],
    });

    await prefs.getByLabel("Esquema de cores").selectOption("dracula");
    await prefs.getByLabel("Tamanho da fonte").fill("15");
    await expect.poll(() => page.locator(".term-host").first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(40, 42, 54)");
    await m.step(page, {
      title: "Esquemas de cores do terminal",
      text: `Há **dez esquemas** prontos: SSH Remote (escuro e claro), Dracula, Nord, Gruvbox, One Dark, Monokai, Solarized (escuro e claro) e GitHub (claro). A **amostra** mostra texto, cores do \`ls\` e seleção. **Automático** segue o tema da interface; um esquema fixo vale em qualquer tema. A **família da fonte** (JetBrains Mono, Fira Code, Cascadia Code…) também é configurável.`,
      shot: "esquemas",
      callouts: [
        { target: prefs.getByLabel("Esquema de cores"), at: "tl", label: "Esquema escolhido: **Dracula**." },
        { target: prefs.getByLabel("Família da fonte"), at: "tl", label: "**Família da fonte** do terminal." },
        { target: prefs.getByTestId("scheme-preview"), at: "tl", label: "**Amostra** do esquema e da fonte." },
      ],
    });
    await page.keyboard.press("Escape");
    await expect(prefs).toBeHidden();

    await m.step(page, {
      title: "Valendo na sessão aberta",
      text: `Ao fechar as Preferências, o terminal que já estava aberto aparece com o esquema e a fonte novos, **sem reconectar**. Sessões abertas depois também usam a sua escolha.`,
      shot: "aplicado",
      callouts: [
        { target: page.locator(".term-host").first(), at: "tr", label: "O terminal **já está** com o esquema e a fonte novos." },
        { target: treeRow(page, "web-01"), at: "tr", label: "As conexões e suas cores continuam como estavam." },
      ],
      notes: [{ kind: "dica", text: "Quer que a interface acompanhe o computador? Em **Tema da interface**, escolha **Sistema**. O esquema do terminal só acompanha se estiver em **Automático**." }],
    });

    // Um esquema só para uma conexão.
    await treeRow(page, "web-01").hover();
    await treeRow(page, "web-01").getByTitle("Editar").click();
    const edit = page.locator(".modal").first();
    await edit.getByRole("tab", { name: "Terminal" }).click();
    const schemeField = edit.getByLabel("Esquema de cores do terminal", { exact: true });
    await schemeField.selectOption({ label: "Gruvbox (escuro)" });
    await m.step(page, {
      title: "Um esquema só para esta conexão (ou pasta)",
      text: `Na aba **Terminal** do cadastro de uma **conexão** (e no cadastro de uma **pasta**, em *Esquema do terminal*) dá para escolher um **esquema de cores só para ela**: por exemplo, **produção com um fundo diferente**, para você nunca confundir os ambientes. **Usar o das Preferências** mantém o esquema global. Em **Herdar da pasta**, vale o da pasta mais próxima que define um (como usuário e porta). Os esquemas importados de temas também aparecem na lista.`,
      shot: "esquema-por-conexao",
      crop: edit,
      callouts: [{ target: schemeField, at: "tl", label: "Esquema **desta** conexão; vale ao salvar, até na sessão aberta." }],
    });
    await edit.getByRole("button", { name: "Salvar" }).click();
    await expect(page.locator(".term-host").first()).toBeVisible();
    // Mouse no terminal.
    await page.getByRole("button", { name: "Preferências" }).click();
    const prefs2 = page.getByRole("dialog", { name: "Preferências" });
    await prefs2.getByRole("tab", { name: "Terminal" }).click();
    await prefs2.getByRole("radio", { name: /PuTTY/ }).check();
    await m.step(page, {
      title: "Mouse no terminal: menu, mRemoteNG ou Windows Terminal",
      text: `Em **Preferências > Terminal > Mouse no terminal** você escolhe como o mouse se comporta. **Menu** (o padrão) abre o menu com **Copiar**, **Colar** e as demais ações. **Estilo mRemoteNG/PuTTY**: selecionar o texto **já copia** e o **botão direito cola**. **Estilo Windows Terminal**: o botão direito **copia** se houver seleção e, sem seleção, **cola**.`,
      shot: "mouse",
      crop: prefs2.getByRole("radiogroup", { name: "Mouse no terminal" }),
      callouts: [
        { target: prefs2.getByRole("radio", { name: /PuTTY/ }), at: "tl", label: "Aqui: **selecionar copia** e o botão direito **cola**." },
      ],
      notes: [
        { kind: "dica", text: "Em **qualquer** modo, **Shift + botão direito** abre o menu completo (Duplicar sessão, Buscar, Fechar aba…)." },
        { kind: "dica", text: "O mouse também pode ser **por conexão**: no formulário da conexão (**Mouse no terminal desta conexão**) ou no menu do terminal (**Shift + botão direito > Mouse desta conexão**). Quem tem modo próprio ignora a preferência global; **Global** volta a segui-la. Vale na hora nas sessões abertas, e é por **conexão**, não por aba." },
        { kind: "atencao", text: "No estilo mRemoteNG/PuTTY **cada seleção substitui** o que estava na área de transferência, mesmo que você só quisesse destacar o texto." },
      ],
    });
    // Programas de tela cheia: copiar (OSC 52) e mouse capturado.
    const fullscreen = prefs2.locator("section").filter({ hasText: "Programas de tela cheia" });
    await fullscreen.scrollIntoViewIfNeeded();
    await m.step(page, {
      title: "Programas de tela cheia: copiar e selecionar (sbx claude, vim, tmux)",
      text: `Programas como o **sbx claude**, o **vim** e o **tmux** têm duas particularidades. **1) Copiam por conta própria:** o texto que você seleciona **neles** vai para a área de transferência por uma sequência do terminal (**OSC 52**). A opção **Permitir que programas copiem para a área de transferência** (ligada por padrão, como no Windows Terminal) deixa isso funcionar; a aba avisa a cada cópia. **2) Capturam o mouse:** enquanto o programa está aberto, **arrastar não seleciona** o texto do terminal. Segure **Shift** para selecionar, ou ligue **Sempre selecionar com o mouse**: o aplicativo ignora a captura e a seleção e o **modo de mouse** acima voltam a valer sempre.`,
      shot: "tela-cheia",
      crop: fullscreen,
      callouts: [
        { target: fullscreen.locator("label.check").nth(0), at: "tr", label: "**Copiar por OSC 52**: só **grava**; o programa nunca lê a sua área de transferência." },
        { target: fullscreen.locator("label.check").nth(1), at: "tr", label: "**Sempre selecionar** com o mouse, mesmo com o mouse capturado pelo programa." },
      ],
      notes: [
        { kind: "dica", text: "As duas opções também são **por conexão**: no formulário da conexão, aba **Terminal** (**Permitir/Bloquear** e **Sempre selecionar/Deixar o programa usar o mouse**). Quem tem valor próprio ignora a preferência global." },
        { kind: "atencao", text: "Ligando **Sempre selecionar com o mouse**, os **cliques deixam de chegar ao programa** (por exemplo, clicar numa opção de um menu dele). O teclado continua igual." },
        { kind: "atencao", text: "Num servidor **SSH** que você não controla, deixar copiar permite que ele **troque o que está na sua área de transferência**. Se isso preocupa, bloqueie na conexão." },
      ],
    });
    await page.keyboard.press("Escape");
  },
};
export default chapter;
