import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { answerPicker, ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "arquivos-sftp",
  title: "Arquivos (SFTP): enviar e baixar",
  intro: `O **painel de arquivos** mostra as pastas do servidor ao lado das suas sessões e deixa **enviar**, **baixar**, **criar pastas**, **renomear** e **apagar** sem sair do aplicativo. Ele usa o **SFTP** do próprio servidor, com a mesma autenticação da conexão (senha, chave, agente, 2FA e jump host).`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await treeRow(page, "web-01").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Abrir arquivos (SFTP)" }).click();
    const grid = page.getByRole("grid", { name: "Arquivos" });
    await expect(grid).toBeVisible();
    await m.step(page, {
      title: "Abrindo o painel de arquivos",
      text: `Clique com o **botão direito** numa conexão e escolha **Abrir arquivos (SFTP)** (no menu do terminal, o item se chama **Abrir arquivos desta conexão**). Abre uma **nova aba** (na última visão que você usou; por padrão, a lista) com a pasta inicial do seu usuário: **pastas primeiro**, depois os arquivos, com tamanho, data e permissões. **Dois cliques** numa pasta entram nela; a **trilha**, o botão **Pasta acima** (ou **Backspace**) e o campo **Caminho** levam a qualquer lugar.`,
      shot: "painel",
      crop: page.locator(".sftp"),
      callouts: [
        { target: page.getByLabel("Caminho"), at: "bl", label: "Digite um **caminho** e aperte Enter." },
        { target: grid.locator('[data-name="logs"]'), at: "tr", label: "**Dois cliques** abrem a pasta." },
        { target: page.getByRole("button", { name: "Enviar arquivos" }), at: "bl", label: "**Enviar** arquivos para esta pasta." },
      ],
      notes: [{ kind: "dica", text: "Só **ver** as pastas não altera nada no servidor: abrir, listar e navegar são leitura. Nada é enviado, criado ou apagado sem uma ação sua." }, { kind: "dica", text: "**Ordenar e achar rápido:** clique no título de uma coluna (**Nome**, **Tamanho**, **Modificado**, **Permissões**) para ordenar; clique de novo para **inverter** (a seta mostra a direção). As **pastas ficam sempre primeiro**, e a escolha é **lembrada**. Em pastas grandes, **digite o começo do nome** para ir direto ao item (sem diferenciar maiúsculas; a mesma letra de novo passa ao próximo; uma pausa recomeça a busca)." }],
    });

    await page.evaluate(() => (window as unknown as { __mock: { setExport(p: string, t: string): void } }).__mock.setExport("/home/usuario/relatorio-mensal.pdf", "x"));
    await page.evaluate(() => (window as unknown as { __mock: { setLocalSize(p: string, n: number): void } }).__mock.setLocalSize("/home/usuario/relatorio-mensal.pdf", 2_621_440));
    await page.getByRole("button", { name: "Enviar arquivos" }).click();
    await answerPicker(page, "/home/usuario/relatorio-mensal.pdf");
    await expect(page.getByLabel("Transferências").locator(".sftp-transfer[data-status=done]")).toHaveCount(1);
    await m.step(page, {
      title: "Enviar e baixar",
      text: `**Enviar** abre o seletor de arquivos do seu computador (dá para escolher **vários**). Para **baixar**, selecione os arquivos (**Ctrl** ou **Shift** para vários), clique em **Baixar** e escolha a pasta de destino. Cada transferência aparece embaixo com **barra de progresso** e um botão para **cancelar**; uma transferência cancelada ou com erro **não deixa arquivo pela metade**.`,
      shot: "transferencias",
      crop: page.locator(".sftp"),
      callouts: [{ target: page.getByLabel("Transferências"), at: "tl", label: "Progresso de cada transferência." }],
      notes: [
        { kind: "atencao", text: "Se o arquivo já existir no destino, o aplicativo **pergunta** antes de substituir; nunca sobrescreve em silêncio." },
        { kind: "dica", text: "Esta **lista** envia e baixa arquivos e também **pastas inteiras** (**Enviar pasta** e **Baixar**). Para copiar **entre dois servidores**, troque para a visão **Dois painéis** (botão no topo do painel; veja o próximo capítulo)." },
      ],
    });

    await grid.locator('[data-name="notas.txt"]').click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Apagar…" })).toBeVisible();
    await m.step(page, {
      title: "Renomear, criar pasta e apagar",
      text: `O **botão direito** num item oferece **Baixar**, **Renomear** (ou **F2**) e **Apagar** (ou **Delete**). **Nova pasta** cria uma pasta na pasta atual. **Apagar sempre pede confirmação** e não pode ser desfeito; apagar uma **pasta** apaga **tudo o que há dentro dela**, e o aviso diz isso.`,
      shot: "menu",
      crop: page.locator(".sftp"),
      callouts: [{ target: page.getByRole("menuitem", { name: "Apagar…" }), at: "tr", label: "**Apagar** sempre confirma antes." }],
      notes: [{ kind: "atencao", text: "O servidor precisa ter o **SFTP** habilitado (é o padrão do OpenSSH). Se não tiver, o painel avisa e você pode **tentar de novo** depois." }],
    });
    await page.keyboard.press("Escape");

    await grid.locator('[data-name="notas.txt"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Permissões…" }).click();
    const perms = page.getByRole("dialog", { name: "Permissões" });
    await perms.getByLabel("Dono: executar").check();
    await m.step(page, {
      title: "Permissões (chmod)",
      text: `**Permissões…** (no botão direito) abre as **caixas de leitura, escrita e execução** do **dono**, do **grupo** e dos **outros**, junto com o **valor octal** (por exemplo, **644** ou **755**): mexer em um atualiza o outro. Em **pastas** há a opção de **aplicar também a tudo o que há dentro**. Com vários itens selecionados, todos recebem o mesmo valor.`,
      shot: "permissoes",
      crop: perms,
      callouts: [{ target: perms.getByLabel("Valor octal"), at: "tr", label: "Digite o valor ou use as caixas." }],
      notes: [{ kind: "atencao", text: "Ao aplicar numa pasta **com tudo dentro**, os **arquivos** recebem as **mesmas** permissões da pasta (inclusive o «executar»). Links simbólicos não são seguidos nem alterados. No **Windows**, este computador não usa permissões desse tipo: só as de um servidor podem ser alteradas." }],
    });
    await perms.getByRole("button", { name: "Cancelar" }).click();

    await grid.locator('[data-name="notas.txt"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar" }).click();
    await page.evaluate(() => (window as unknown as { __mock: { touchEdit(n: string): void } }).__mock.touchEdit("notas.txt"));
    const editing = page.getByRole("region", { name: "Arquivos em edição" });
    await expect(editing).toContainText("alterado");
    await m.step(page, {
      title: "Editar um arquivo do servidor",
      text: `**Editar** (botão direito) baixa o arquivo para uma **pasta temporária só sua** e o abre no **editor padrão** do sistema. Edite e salve por lá: a faixa **Editando** avisa que o arquivo ficou **alterado**. **Nada volta ao servidor sozinho**: só quando você clicar em **Enviar alterações**. **Fechar** (ou **Descartar**, se há alterações não enviadas) apaga a cópia temporária.`,
      shot: "editar",
      crop: page.locator(".sftp"),
      callouts: [{ target: editing.getByRole("button", { name: "Enviar alterações" }), at: "tl", label: "Só aqui o servidor é alterado." }],
      notes: [
        { kind: "atencao", text: "Se **outra pessoa mudou o arquivo no servidor** depois que você o abriu, o aplicativo **pergunta** antes de enviar (enviar mesmo assim **substitui** a mudança dela). A comparação usa a data de modificação, em segundos." },
        { kind: "dica", text: "Por segurança, **arquivos executáveis** (.exe, .bat, .ps1, .js, .desktop…) **não são abertos** pelo aplicativo, e o limite é **5 MB** (para arquivos maiores, baixe)." },
        { kind: "dica", text: "**Ordenar e achar rápido:** clique no título de uma coluna (**Nome**, **Tamanho**, **Modificado**, **Permissões**) para ordenar; clique de novo para **inverter**. As **pastas ficam sempre primeiro**, e a escolha é **lembrada**. Em pastas grandes, **digite o começo do nome** para ir direto ao item. **Baixar** e **Enviar pasta** também levam **pastas inteiras**." },
        { kind: "dica", text: "No **terminal**, o menu **Abrir arquivos na pasta atual do terminal** leva o painel direto à pasta em que o shell está. Isso só funciona se o **seu shell informar a pasta** (OSC 7); no bash, por exemplo, você pode acrescentar ao `~/.bashrc` do servidor: `PROMPT_COMMAND='printf \"\\e]7;file://%s%s\\a\" \"$HOSTNAME\" \"$PWD\"'`. O aplicativo **nunca configura isso por você**; sem a informação, o item fica desabilitado." },
      ],
    });
  },
};
export default chapter;
