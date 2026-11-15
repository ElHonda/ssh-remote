import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready, typeCommand } from "../lib/actions";

const chapter: Chapter = {
  id: "assistente-de-comandos",
  title: "Lembrar e sugerir comandos",
  intro: `O aplicativo **lembra o que você digita** nos terminais e ajuda a repetir comandos: mostra o **complemento** do que você começou a escrever e deixa **escolher entre os últimos comandos** que começam igual. Tudo acontece **no seu computador**: o aplicativo **nunca escreve nada no servidor** além do que você mesmo digitaria.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await openSession(page, "web-01");
    await typeCommand(page, "echo um");
    await typeCommand(page, "echo dois");
    await typeCommand(page, "echo tres");
    await page.locator(".xterm").last().click();
    await page.keyboard.type("ec", { delay: 10 });
    await expect(page.locator(".cmd-ghost")).toHaveAttribute("data-ghost", "ho tres");
    await m.step(page, {
      title: "A sugestão em cinza",
      text: `Comece a digitar um comando que você já usou: o **complemento** aparece em **cinza**, depois do cursor, com o comando **mais recente** que começa igual. Aperte **→** para **completar** a linha (o aplicativo só envia as teclas que faltam). A sugestão **nunca é executada sozinha**: **Enter** manda só o que você digitou.`,
      shot: "sugestao",
      crop: page.locator(".pane"),
      callouts: [{ target: page.locator(".cmd-ghost"), at: "tr", label: "Sugestão: o complemento do comando mais recente. **→** completa." }],
    });

    await page.keyboard.type("ho", { delay: 10 });
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    await page.getByRole("dialog", { name: "Preferências" }).getByLabel(/Prévia/).check();
    await page.keyboard.press("Escape");
    await page.locator(".xterm").last().click();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(page.locator(".assist-list")).toBeVisible();
    await m.step(page, {
      title: "Escolhendo com ↑",
      text: `Com a opção **Prévia: ↑ abre a lista de comandos lembrados** ligada (Preferências > Assistente de comandos), digitou o começo de um comando? Aperte **↑** para ver os **últimos comandos com aquele começo**, do mais recente ao mais antigo, e **↑ ↓** para escolher. **Enter** **executa** o escolhido, **→** só o **completa** (para você editar) e **Esc** cancela. Com a opção **desligada** (o padrão), o **↑** é sempre do próprio terminal (o histórico do servidor).`,
      shot: "escolha",
      crop: page.locator(".pane"),
      callouts: [{ target: page.locator(".assist-list"), at: "tr", label: "Comandos com o mesmo começo. O escolhido fica em destaque." }],
      notes: [{ kind: "atencao", text: "O assistente só conhece **o que você digitou neste aplicativo**: no começo o histórico está **vazio** e, sem correspondência, o **↑** vai para o histórico do próprio servidor, como num terminal comum. O aplicativo **não lê** o histórico do servidor (isso exigiria executar comandos lá). Quando o **↑** não age, uma **dica** aparece dizendo o motivo." }, { kind: "dica", text: "O histórico é **por conexão** (o de produção não aparece em homologação), mas você pode usar o de **todas** as conexões nas Preferências." }],
    });
    await page.keyboard.press("Escape");

    await page.keyboard.press("Backspace"); // a linha estava «echo»: fica «ech»
    await page.keyboard.press("Control+Space");
    const completar = page.getByRole("listbox", { name: "Autocompletar comandos" });
    await expect(completar).toBeVisible();
    await m.step(page, {
      title: "Autocompletar com Ctrl+Espaço",
      text: `Aperte **Ctrl+Espaço** (como nos editores de código) para abrir o **autocompletar**: uma lista dos comandos lembrados que continuam o que você digitou, **de todas as conexões**. O mesmo comando usado em várias conexões aparece **uma vez**, com as conexões de onde vem e o **total de usos** (por exemplo, *web-01, web-02 · 4×*). **↑ ↓** escolhem, **Enter**, **Tab** ou **→ completam** a linha **sem executar** (você confere e aperta Enter) e **Esc** fecha. A lista se **refina enquanto você digita** (e amplia com Backspace). Também funciona com a linha vazia.`,
      shot: "autocompletar",
      crop: page.locator(".pane"),
      callouts: [
        { target: completar.locator(".assist-sort"), at: "tr", label: "A ordem atual. **Ctrl+Espaço de novo** alterna entre **mais recentes** e **mais usados**." },
        { target: completar.locator('[role="option"]').first(), at: "tr", label: "O escolhido (e o texto cinza mostra o que falta)." },
      ],
      notes: [
        { kind: "dica", text: "A ordem (**mais recentes** ou **mais usados**) também vale para o texto cinza e para a lista do ↑, e fica guardada. Dá para trocá-la em **Preferências > Assistente de comandos > Ordem das sugestões**. Comandos **fixados** (tela *Gerenciar comandos…*) vêm sempre primeiro." },
        { kind: "atencao", text: "O **Ctrl+Espaço** só age no prompt de um **shell**. Em programas de tela cheia (vim, less, htop…) ele segue para o programa, e depois de editar a linha com setas, Tab ou Home/End o app avisa que **pausou** (ele não vê o cursor do servidor)." },
      ],
    });
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Preferências" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    await prefs.getByRole("tab", { name: "Assistente de comandos" }).click();
    await expect(prefs).toBeVisible();
    await prefs.getByRole("radiogroup", { name: "Assistente de comandos" }).scrollIntoViewIfNeeded();
    await m.step(page, {
      title: "Preferências do assistente",
      text: `Em **Preferências > Assistente de comandos** você escolhe **lembrar neste computador** (o histórico fica guardado entre as aberturas), **só enquanto o aplicativo está aberto** (nada vai ao disco) ou **desligado**. Também escolhe de onde vêm as sugestões e pode **apagar o histórico** quando quiser.`,
      shot: "preferencias",
      crop: prefs.locator("section", { has: page.getByRole("radiogroup", { name: "Assistente de comandos" }) }),
      callouts: [
        { target: prefs.getByRole("radiogroup", { name: "Assistente de comandos" }), at: "tl", label: "Onde o histórico é guardado (ou desligado)." },
        { target: prefs.getByRole("button", { name: "Apagar histórico" }), at: "tl", label: "Apaga tudo o que foi lembrado (pede confirmação)." },
      ],
      notes: [
        { kind: "atencao", text: "**Senhas não são lembradas**: o que você digita depois de um pedido de senha (sudo, ssh…) é ignorado, assim como comandos com **tokens, chaves ou senhas** (por exemplo, \\`export API_TOKEN=…\\`, \\`curl -u usuario:senha\\`, \\`mysql -pSenha\\`) e linhas que **começam com espaço**. Mesmo assim, o histórico fica em um arquivo **sem criptografia** neste computador: se preferir não guardar, use **Só enquanto o aplicativo está aberto**." },
        { kind: "dica", text: "**Prévia:** o **↑** do assistente só funciona com **Preferências > Assistente de comandos > ↑ abre a lista de comandos lembrados** ligada (desligada, o padrão, o **↑** vai ao histórico do servidor, e a sugestão em cinza e o **→** continuam). Ligada, o **↑** também funciona com a **linha vazia** (logo após o prompt de um shell): mostra os comandos mais recentes." },
        { kind: "dica", text: "O assistente só age quando tem **certeza** do que está na linha. Se você edita com as **setas**, **Home/End** ou **Tab**, ele deixa aquela linha de lado (não sugere e não grava), porque não vê o cursor do servidor (o aviso diz qual tecla causou isso). O app ignora as respostas automáticas do terminal (cores, posição do cursor), que não são teclas. Também fica **desligado** em programas de tela cheia (vim, less, htop) e em prompts que não são de shell (python, mysql…)." },
      ],
    });

    await prefs.getByRole("button", { name: "Gerenciar comandos…" }).click();
    const cmds = page.getByRole("dialog", { name: "Comandos lembrados" });
    await expect(cmds).toBeVisible();
    await cmds.locator("[data-command]").first().click();
    await m.step(page, {
      title: "Gerenciando os comandos lembrados",
      text: `**Gerenciar comandos…** abre a tela **Comandos lembrados**: tudo o que o assistente guardou, por conexão (ou de **todas** de uma vez), com quantas vezes cada comando foi usado e quando foi o último uso. **Buscar** filtra por qualquer trecho. Selecione um ou vários (**Ctrl** ou **Shift**) e use os botões: **Fixar** (o comando aparece **primeiro** nas sugestões e **nunca sai** pelo limite de 1000 por conexão), **Adicionar** (escreva um comando que quer sempre à mão; ele já entra fixado), **Editar** (ou dois cliques), **Copiar para…** outra conexão, **Criar snippet** e **Remover** (sempre com confirmação). Com uma conexão escolhida, **Apagar todos desta conexão…** limpa só ela.`,
      shot: "gerenciar",
      crop: cmds,
      callouts: [
        { target: cmds.getByLabel("Conexão", { exact: true }), at: "bl", label: "Filtre por conexão ou veja **todas**." },
        { target: cmds.getByRole("button", { name: "Fixar", exact: true }), at: "bl", label: "**Fixar**: aparece primeiro nas sugestões." },
        { target: cmds.getByRole("button", { name: "Criar snippet" }), at: "br", label: "Vira um **snippet** (só cola no prompt)." },
      ],
      notes: [
        { kind: "dica", text: "O que você **adiciona** passa pelo mesmo filtro de segurança: comandos com **senhas, tokens ou chaves**, que começam com espaço ou têm várias linhas **não são guardados** (para várias linhas, use um snippet)." },
        { kind: "dica", text: "A tela também funciona com o assistente **desligado**: o que já foi lembrado continua aí para você revisar ou apagar." },
      ],
    });
    await cmds.getByRole("button", { name: "Fechar" }).click();
  },
};
export default chapter;
