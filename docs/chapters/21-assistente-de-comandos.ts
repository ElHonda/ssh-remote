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

    await page.keyboard.press("Control+Space");
    const completar = page.getByRole("listbox", { name: "Autocompletar comandos" });
    await expect(completar).toBeVisible();
    await m.step(page, {
      title: "Autocompletar com Ctrl+Espaço",
      text: `Aperte **Ctrl+Espaço** (como nos editores de código) para abrir o **autocompletar**: uma lista dos comandos lembrados que continuam o que você digitou, **de todas as conexões**. O mesmo comando usado em várias conexões aparece **uma vez**, com as conexões de onde vem e o **total de usos** (por exemplo, *web-01, web-02 · 4×*). **↑ ↓** escolhem, **Enter**, **Tab** ou **→ completam** a linha **sem executar** (você confere e aperta Enter), **Del** **esquece** o comando escolhido (em todas as conexões) e **Esc** fecha. A lista se **refina enquanto você digita** (e amplia com Backspace). Também funciona com a linha vazia.`,
      shot: "autocompletar",
      crop: page.locator(".pane"),
      callouts: [
        { target: completar.locator(".assist-sort"), at: "tr", label: "A ordem atual. **Ctrl+Espaço de novo** alterna entre **mais recentes** e **mais usados**." },
        { target: completar.locator('[role="option"]').first(), at: "tr", label: "O escolhido (e o texto cinza mostra o que falta)." },
      ],
      notes: [
        { kind: "dica", text: "A ordem (**mais recentes** ou **mais usados**) também vale para o texto cinza e fica guardada. Dá para trocá-la em **Preferências > Assistente de comandos > Ordem das sugestões**. Comandos **fixados** (tela *Gerenciar comandos…*) vêm sempre primeiro." },
        { kind: "atencao", text: "O **Ctrl+Espaço** só age no prompt de um **shell**. Em programas de tela cheia (vim, less, htop…) ele segue para o programa, e, ao editar a linha com setas, Tab ou Home/End, o app pode **pausar** e avisar (ele não vê o cursor do servidor)." },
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
        { kind: "atencao", text: "Só ficam na lista os comandos que **não deram erro**: depois de cada comando, o aplicativo olha a saída e **descarta** o que mostrou mensagens como *command not found*, *No such file or directory*, *Permission denied* ou erros do shell. Ele **não vê o código de saída** (isso exigiria configurar o servidor), então é uma **leitura da mensagem**: um comando que falha **sem escrever nada** ainda é lembrado. Para tirar esse tipo de comando, use **Del** na lista ou a tela *Gerenciar comandos…*." },
        { kind: "dica", text: "O **↑** e o **↓** são **sempre do terminal** (o histórico do servidor): o assistente só usa o **→** (texto cinza) e o **Ctrl+Espaço** (lista)." },
        { kind: "dica", text: "O assistente só age quando tem **certeza** do que está na linha. Se você edita com as **setas**, **Home/End** ou **Tab**, ele pausa naquela linha (não sugere e não grava), porque não vê o cursor do servidor (o aviso diz qual tecla causou isso). Ele relê a tela e **volta sozinho** quando a linha é o prompt mais um texto com o cursor **no fim** (é o que costuma acontecer depois do **Tab**); com o cursor no meio da linha, continua pausado até você apagar a linha ou apertar **Enter**. O app ignora as respostas automáticas do terminal (cores, posição do cursor), que não são teclas. Também fica **desligado** em programas de tela cheia (vim, less, htop) e em prompts que não são de shell (python, mysql…)." },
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
        { kind: "dica", text: "**Exportar…** grava os comandos do filtro atual (uma conexão ou todas) num arquivo JSON, e **Importar…** soma os de um arquivo ao que já existe. Na importação, cada grupo vai para a conexão de **mesmo id** ou, se não houver, de **mesmo nome**; o resto é ignorado e avisado. Os comandos passam pelo **mesmo filtro de segurança** (nada com senha ou token entra). O arquivo exportado **não é criptografado**." },
        { kind: "dica", text: "A tela também funciona com o assistente **desligado**: o que já foi lembrado continua aí para você revisar ou apagar." },
      ],
    });
    await cmds.getByRole("button", { name: "Fechar" }).click();
  },
};
export default chapter;
