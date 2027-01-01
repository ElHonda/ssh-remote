import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready, treeRow, typeCommand } from "../lib/actions";

const chapter: Chapter = {
  id: "sessoes",
  title: "Sessões, abas e painéis",
  intro: `Cada conexão aberta vira uma **aba** com um terminal completo. Você pode abrir várias ao mesmo tempo, dividir a tela e arrastar as abas para organizar o seu espaço de trabalho.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);

    await openSession(page, "web-01");
    await typeCommand(page, "whoami", "deploy");
    await typeCommand(page, "ls", "backup.tar.gz");
    await m.step(page, {
      title: "Abrindo uma sessão",
      text: `Dê **dois cliques** numa conexão (ou clique em **▶** na linha). A sessão abre numa aba e o terminal já fica pronto para digitar. O aplicativo usa a senha do cofre e confere a identidade do servidor: na **primeira vez** com um servidor novo, mostra a impressão digital da chave e pede que você **confie** (veja *Testes de conexão e segurança*); depois, se a chave mudar, a conexão é bloqueada.`,
      shot: "sessao",
      callouts: [
        { target: page.locator(".dv-tab", { hasText: "web-01" }).first(), label: "A **aba** da sessão, com o nome da conexão." },
        { target: page.locator(".xterm").last(), at: "tr", label: "O **terminal**: clique nele e digite; ele responde ao teclado como um terminal comum." },
      ],
      notes: [{ kind: "dica", text: "Observe o usuário **deploy**: a conexão web-01 não tem usuário próprio, ele vem da pasta Produção (veja *Pastas que passam valores adiante*)." }],
    });

    await openSession(page, "web-02");
    await m.step(page, {
      title: "Várias sessões ao mesmo tempo",
      text: `Cada conexão aberta ganha a sua própria aba. Clique numa aba para alternar entre elas. Os terminais continuam rodando em segundo plano.`,
      shot: "abas",
      crop: page.locator(".dv-tabs-and-actions-container").first(),
      callouts: [
        { target: page.locator(".dv-tab", { hasText: "web-01" }).first(), label: "Aba da primeira sessão." },
        { target: page.locator(".dv-tab", { hasText: "web-02" }).first(), label: "Aba da segunda sessão (ativa)." },
      ],
    });

    const page2 = await m.open(labSeed());
    await ready(page2);
    await treeRow(page2, "Produção").hover();
    await treeRow(page2, "Produção").click({ button: "right" });
    await page2.getByRole("menuitem", { name: "Abrir todas", exact: true }).click();
    await expect(page2.locator(".dv-tab")).toHaveCount(3);
    await expect(page2.locator(".xterm-rows").first()).toContainText(":~$");
    await m.step(page2, {
      title: "Abrindo uma pasta inteira",
      text: `Clique com o **botão direito** na pasta e escolha **Abrir todas** para abrir **todas as conexões dela de uma vez**. Elas se distribuem numa **grade** de painéis do mesmo tamanho, ideal para acompanhar vários servidores lado a lado.`,
      shot: "pasta-em-grade",
      hover: treeRow(page2, "Produção"),
      callouts: [
        { target: treeRow(page2, "Produção"), label: "Botão direito na pasta, **Abrir todas**." },
        { target: page2.locator(".dv-tab", { hasText: "web-01" }).first(), label: "Cada painel tem a sua aba e o seu terminal." },
      ],
    });

    // Divisão de verdade: arrasta a aba da segunda sessão até a borda direita do painel.
    const area = page.locator(".dv-groupview").first();
    const box = (await area.boundingBox())!;
    await expect(page.locator(".dv-groupview")).toHaveCount(1);
    await page.locator(".dv-tab", { hasText: "web-02" }).first().dragTo(area, { targetPosition: { x: box.width - 40, y: box.height / 2 } });
    await expect(page.locator(".dv-groupview")).toHaveCount(2);
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$");
    await m.step(page, {
      title: "Dividindo a tela",
      text: `Arraste uma **aba** até a borda de um painel para **dividir** a tela: os dois terminais ficam lado a lado. Solte a aba sobre as abas de outro painel para juntá-las, e arraste a linha entre dois painéis para mudar o tamanho de cada um. Para fechar uma sessão, clique no **×** da aba.`,
      shot: "dividida",
      callouts: [
        { target: page.locator(".dv-tab", { hasText: "web-01" }).first(), label: "Primeiro painel, com a sessão **web-01**." },
        { target: page.locator(".dv-tab", { hasText: "web-02" }).first(), label: "Segundo painel, com a sessão **web-02**, lado a lado." },
      ],
      notes: [{ kind: "dica", text: "A disposição das abas é guardada sozinha. Na próxima vez, o aplicativo oferece **reabrir a última sessão** (veja o capítulo *Reabrindo a última sessão*)." }],
    });

    // Duplicar a sessão: nova aba para o mesmo host, no mesmo painel.
    const dup = page.getByTitle("Duplicar sessão (nova aba no mesmo host)").first();
    await dup.click();
    await expect(page.locator(".dv-tab", { hasText: "web-01" })).toHaveCount(2);
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$");
    await m.step(page, {
      title: "Duplicando uma sessão",
      text: `Precisa de **dois terminais no mesmo servidor**? Clique em **Duplicar sessão** (o ícone de duas folhas, no canto do painel): abre uma **nova aba** para o mesmo host, com uma conexão SSH própria. Depois, arraste a aba para uma borda se quiser os dois lado a lado.`,
      shot: "duplicar-sessao",
      crop: page.locator(".dv-tabs-and-actions-container").first(),
      callouts: [
        { target: page.locator(".dv-tab", { hasText: "web-01" }).first(), label: "A aba **original**." },
        { target: page.locator(".dv-tab", { hasText: "web-01" }).nth(1), label: "A **cópia**: outra sessão no mesmo host." },
        { target: dup, at: "bl", label: "**Duplicar sessão**." },
      ],
    });

    // Painel flutuante.
    await page.getByTitle("Destacar como painel flutuante").first().click();
    await expect(page.locator(".dv-resize-container")).toHaveCount(1);
    await m.step(page, {
      title: "Painéis flutuantes",
      text: `Clique em **Destacar como painel flutuante** (o ícone de janela sobreposta) para soltar a **aba ativa** **por cima** da tela, como uma janela: arraste pelo cabeçalho para mover e pelas bordas para redimensionar. Para devolver, clique em **Encaixar na grade**. Os painéis flutuantes também são guardados e reabertos com o resto do layout.`,
      shot: "flutuante",
      callouts: [
        { target: page.locator(".dv-resize-container").first(), at: "tr", label: "O grupo **flutuando** sobre a tela." },
        { target: page.getByTitle("Encaixar na grade").first(), at: "bl", label: "**Encaixar na grade**: devolve o painel ao seu lugar." },
      ],
      notes: [{ kind: "dica", text: "Também dá para segurar **Shift** e arrastar uma aba para fazê-la flutuar." }],
    });

    // Arrastar uma conexão da árvore para a área de sessões.
    const page3 = await m.open(labSeed());
    await ready(page3);
    await openSession(page3, "web-01");
    const area3 = page3.locator(".dv-groupview").first();
    const box3 = (await area3.boundingBox())!;
    await treeRow(page3, "db-01").dragTo(area3, { targetPosition: { x: box3.width - 40, y: box3.height / 2 } });
    await expect(page3.locator(".dv-groupview")).toHaveCount(2);
    await expect(page3.locator(".dv-tab", { hasText: "db-01" })).toHaveCount(1);
    await expect(page3.locator(".xterm-rows").last()).toContainText(":~$");
    await m.step(page3, {
      title: "Arrastando uma conexão para a tela",
      text: `Em vez de dar dois cliques, **arraste a conexão** da barra lateral e solte na área de sessões. Solte na **borda** de um painel para dividir a tela, no **centro** para abrir como nova aba desse painel, ou numa área vazia para abrir como primeira sessão. Arrastar uma **pasta** abre todas as conexões dela.`,
      shot: "arrastar-conexao",
      callouts: [
        { target: page3.locator(".dv-tab", { hasText: "web-01" }).first(), label: "Sessão que já estava aberta." },
        { target: page3.locator(".dv-tab", { hasText: "db-01" }).first(), label: "Conexão **solta na borda direita**: abriu num painel ao lado." },
      ],
    });

    // Terminal local: um shell deste computador, sem conexão salva.
    const pageL = await m.open(labSeed());
    await ready(pageL);
    const localBtn = pageL.getByRole("button", { name: "Shell local (bash)", exact: true });
    await localBtn.click();
    await expect(pageL.locator(".xterm-rows").last()).toContainText("$");
    await m.step(pageL, {
      title: "Terminal local: um shell deste computador",
      text: `O botão **terminal** da barra lateral abre uma aba com um **shell deste computador**, sem SSH e sem conexão salva: **PowerShell** no Windows (**Terminal local**; se não houver PowerShell, o **Prompt de Comando**) e o seu **\`$SHELL\`** no Linux e no macOS (**Shell local**). Ele funciona como as outras abas: busca, copiar e colar, cores, renomear com **F2** e **log da sessão** (na pasta *Terminal local*, se o log estiver ligado nas Preferências).`,
      shot: "terminal-local",
      callouts: [
        { target: localBtn, at: "tr", label: "**Terminal local** (no Windows) ou **Shell local** (Linux e macOS)." },
        { target: pageL.locator(".dv-tab", { hasText: "Shell local" }).first(), label: "A **aba**: não pertence a nenhuma conexão." },
      ],
      notes: [{ kind: "atencao", text: "O shell local roda **com o seu usuário, neste computador**: o que você digitar ali vale de verdade. O aplicativo não executa nada sozinho: só abre o shell quando você clica." }, { kind: "dica", text: "Sem túneis, reconexão automática, duplicar sessão nem arquivos remotos: esses recursos são das conexões SSH." }],
    });

    // Barra lateral mínima, com a árvore por cima.
    const pageB = await m.open(labSeed());
    await ready(pageB);
    await openSession(pageB, "web-01");
    await pageB.getByRole("button", { name: "Deixar a barra lateral mínima" }).click();
    const rail = pageB.getByRole("navigation", { name: "Barra lateral mínima" });
    await expect(pageB.locator(".tree")).toBeHidden();
    await m.step(pageB, {
      title: "Barra lateral mínima",
      text: `Para dar mais espaço ao terminal, clique no botão de **painel** no alto da barra lateral (ou use **Ctrl+Shift+E**). A barra vira uma **faixa só com ícones**: abrir a barra, conexões, nova conexão, terminal local, tema, preferências e ajuda. Os terminais abertos **se ajustam ao espaço novo** sem perder nada. A escolha fica **lembrada** na próxima vez que você abrir o aplicativo.`,
      shot: "barra-minima",
      callouts: [
        { target: rail, at: "tr", label: "A **faixa de ícones**. O primeiro botão abre a barra de volta (Ctrl+Shift+E) e o da **pasta** mostra a árvore de conexões por cima do terminal." },
      ],
    });
    await rail.getByRole("button", { name: "Conexões", exact: true }).click();
    await expect(pageB.locator(".tree")).toBeVisible();
    await m.step(pageB, {
      title: "Ver as conexões com a barra mínima",
      text: `Passe o mouse no ícone de **Conexões** (ou clique nele) para ver a árvore **por cima** do terminal, sem empurrá-lo. Dê dois cliques numa conexão para abri-la: a árvore se recolhe sozinha. Ela também some quando o mouse sai dela ou com **Esc**. Para fixar a barra aberta de novo, use o botão de painel da própria árvore.`,
      shot: "barra-minima-arvore",
      callouts: [
        { target: pageB.locator(".sidebar .tree"), at: "tr", label: "A **árvore** aparece por cima; o terminal continua do mesmo tamanho." },
      ],
      notes: [{ kind: "dica", text: "**Ctrl+Shift+L** (ir para a busca) também reabre a barra, para que o campo de busca esteja visível." }],
    });

    // Menu da aba e fechamento com confirmação.
    const page4 = await m.open(labSeed());
    await ready(page4);
    await openSession(page4, "web-01");
    const tab4 = page4.locator(".dv-tab", { hasText: "web-01" }).first();
    await tab4.click({ button: "right" });
    await expect(page4.getByRole("menuitem")).toHaveText(["Renomear", "Duplicar", "Fechar"]);
    await m.step(page4, {
      title: "Menu da aba: renomear, duplicar e fechar",
      text: `Clique com o **botão direito** numa aba para abrir o menu. **Renomear** dá um nome seu à aba (por exemplo, “logs do deploy”). O nome escolhido é guardado junto com o layout (veja o passo seguinte). **Duplicar** abre outra sessão no mesmo host e **Fechar** encerra a aba.`,
      shot: "menu-da-aba",
      callouts: [
        { target: page4.getByRole("menuitem", { name: "Renomear" }), at: "tr", label: "**Renomear** a aba." },
        { target: page4.getByRole("menuitem", { name: "Duplicar" }), at: "tr", label: "**Duplicar**: outra sessão no mesmo host." },
        { target: page4.getByRole("menuitem", { name: "Fechar" }), at: "tr", label: "**Fechar** a aba." },
      ],
    });

    await page4.getByRole("menuitem", { name: "Renomear" }).click();
    const renaming = page4.getByLabel("Nome da aba");
    await expect(renaming).toBeFocused();
    await renaming.fill("logs do deploy");
    await m.step(page4, {
      title: "Renomear a aba no próprio título",
      text: `**Renomear** (no menu), o **duplo clique** no título da aba e a tecla **F2** (na aba ativa) editam o nome **ali mesmo**, no título: **Enter** confirma, **Esc** cancela e clicar fora também confirma. Deixe em branco para **voltar ao nome da conexão**.`,
      shot: "renomear-aba",
      crop: page4.locator(".dv-tabs-and-actions-container").first(),
      callouts: [{ target: renaming, at: "bl", label: "O nome é digitado no título. **Enter** confirma, **Esc** cancela." }],
      notes: [{ kind: "dica", text: "O **F2** só renomeia a aba quando o foco está no terminal ou nas abas; na **árvore** de conexões e nas **listas de arquivos** o F2 continua renomeando o item, e num programa de tela cheia (mc, htop…) ele segue para o programa." }],
    });
    await page4.keyboard.press("Escape");
    await expect(renaming).toHaveCount(0);
    await tab4.click({ button: "right" });
    await page4.getByRole("menuitem", { name: "Fechar" }).click();
    await expect(page4.getByRole("heading", { name: "Fechar a sessão?" })).toBeVisible();
    await m.step(page4, {
      title: "Confirmação ao fechar uma sessão ativa",
      text: `Fechar uma aba com a sessão **conectada** encerra o que estiver rodando nela, então o aplicativo pergunta antes. Marque **Não perguntar novamente** se preferir fechar direto (como nas abas de um navegador). Abas de sessões já **encerradas** ou **caídas** fecham sem perguntar. Você também pode fechar uma aba com o **botão do meio** do mouse (a roda) sobre o título; vale a mesma confirmação.`,
      shot: "confirmar-fechar",
      crop: page4.locator(".modal"),
      callouts: [
        { target: page4.getByLabel("Não perguntar novamente"), at: "tl", label: "**Não perguntar novamente**: fecha as próximas direto." },
        { target: page4.getByRole("button", { name: "Fechar sessão" }), at: "tl", label: "Confirma e encerra a sessão." },
      ],
      notes: [{ kind: "dica", text: "Marcou a opção e quer o aviso de volta? Abra **Preferências** e ligue **Perguntar antes de fechar uma sessão ativa** (veja *Tema, cores do terminal e preferências*)." }],
    });

    // Busca no terminal.
    const page5 = await m.open(labSeed());
    await ready(page5);
    await openSession(page5, "web-01");
    await page5.locator(".xterm").last().click();
    await page5.keyboard.press("Control+Shift+F");
    await page5.keyboard.type("Alpine");
    const bar = page5.getByRole("search", { name: "Buscar no terminal" });
    await expect(bar).toContainText("de 3");
    await m.step(page5, {
      title: "Buscando no terminal",
      text: `Aperte **Ctrl+Shift+F** com o terminal em foco para abrir a **busca** no canto da tela. Os resultados ficam destacados no texto e a barra mostra **qual deles** você está vendo e **quantos** existem. **Enter** vai para o próximo, **Shift+Enter** para o anterior e **Esc** fecha a busca e devolve o foco ao terminal. Os botões **Aa** e **.*** diferenciam maiúsculas de minúsculas e ativam expressões regulares.`,
      shot: "busca",
      callouts: [
        { target: bar.getByRole("textbox"), at: "tl", label: "O que você procura." },
        { target: bar.locator(".search-count"), at: "bl", label: "Resultado atual e total." },
        { target: bar.getByRole("button", { name: "Expressão regular" }), at: "bl", label: "Expressão regular." },
      ],
      notes: [{ kind: "dica", text: "A busca percorre o que já saiu na tela e no histórico do terminal da **aba ativa**. Para outra aba, mude de aba e aperte o atalho de novo." }],
    });

    // Menu de contexto do terminal.
    await page5.keyboard.press("Escape");
    await page5.locator(".xterm-rows > div").first().dblclick({ position: { x: 8, y: 6 } });
    await page5.locator(".xterm-rows").last().click({ button: "right", position: { x: 60, y: 40 } });
    const tmenu = page5.getByRole("menu");
    await expect(tmenu).toBeVisible();
    await m.step(page5, {
      title: "Menu do terminal: copiar e colar",
      text: `Clique com o **botão direito** no terminal para abrir o menu: **Copiar** (ativo quando há texto selecionado), **Colar**, **Selecionar tudo**, **Buscar no terminal**, **Duplicar sessão**, **Túneis desta sessão…**, **Abrir arquivos** (da conexão ou da pasta atual do terminal), **Mouse desta conexão** e **Fechar aba**. No terminal local o menu tem só os quatro primeiros. No teclado, **Ctrl+Shift+C** copia e **Ctrl+Shift+V** cola, e **Ctrl+C** continua sendo o interrupt do programa que está rodando.`,
      shot: "menu-terminal",
      callouts: [
        { target: tmenu.getByRole("menuitem", { name: "Copiar" }), at: "tr", label: "**Copiar** a seleção (dê dois cliques numa palavra para selecioná-la)." },
        { target: tmenu.getByRole("menuitem", { name: "Colar" }), at: "tr", label: "**Colar** o que está na área de transferência." },
      ],
      notes: [{ kind: "dica", text: "Prefere **selecionar para copiar** e **botão direito para colar** (como no mRemoteNG/PuTTY ou no Windows Terminal)? Mude em **Preferências > Terminal > Mouse no terminal**; **Shift + botão direito** sempre abre este menu." }, { kind: "dica", text: "Fora de campos de texto e do terminal, o clique direito **não abre nada** onde o aplicativo não tem uma ação a oferecer: não aparece o menu do navegador (Voltar, Atualizar, Imprimir…)." }],
    });
    await page5.keyboard.press("Escape");

    // Janela separada (experimental).
    const page6 = await m.open(labSeed());
    await ready(page6);
    await openSession(page6, "web-01");
    const [popup] = await Promise.all([
      page6.waitForEvent("popup"),
      page6.getByRole("button", { name: "Abrir em janela separada" }).click(),
    ]);
    await popup.waitForLoadState();
    await expect(popup.locator(".dv-tab", { hasText: "web-01" })).toBeVisible();
    await expect(popup.locator(".xterm-rows")).toContainText(":~$");
    await m.step(popup, {
      title: "Janela separada (experimental)",
      text: `Para levar uma sessão **para fora da janela principal** (por exemplo, para **outro monitor**), clique em **Abrir em janela separada** (o ícone de seta para fora, no canto do painel). A **aba ativa** vira uma **janela do sistema** (as outras abas ficam onde estão), com o mesmo terminal e os mesmos botões. As sessões **continuam conectadas**: elas não são reabertas. Para trazer de volta, clique em **Devolver à janela principal** ou simplesmente **feche a janela**.`,
      shot: "janela-separada",
      callouts: [
        { target: popup.getByRole("button", { name: "Devolver à janela principal" }), at: "bl", label: "**Devolver à janela principal** (fechar a janela faz o mesmo)." },
        { target: popup.locator(".dv-tab", { hasText: "web-01" }).first(), at: "bl", label: "A aba e a sessão vieram junto, ainda conectadas." },
      ],
      notes: [
        { kind: "atencao", text: "É um recurso **experimental**. As janelas separadas **não são reabertas** ao reiniciar o aplicativo (as sessões voltam, como sempre, pela opção *Reabrir*, na janela principal), e **caixas de diálogo** (confirmações, preferências…) abrem na janela principal." },
        { kind: "dica", text: "Quer só destacar um painel **dentro** da janela? Use **Destacar como painel flutuante**: ele fica por cima da tela, mas **não sai** da janela principal." },
      ],
    });
    await popup.close({ runBeforeUnload: true });
  },
};
export default chapter;
