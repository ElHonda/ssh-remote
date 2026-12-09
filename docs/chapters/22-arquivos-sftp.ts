import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { ready, treeRow } from "../lib/actions";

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
      text: `Clique com o **botão direito** numa conexão e escolha **Abrir arquivos (SFTP)** (ou use o mesmo item no menu do terminal). Abre uma **nova aba** com a pasta inicial do seu usuário: **pastas primeiro**, depois os arquivos, com tamanho, data e permissões. **Dois cliques** numa pasta entram nela; a **trilha**, o botão **Pasta acima** (ou **Backspace**) e o campo **Caminho** levam a qualquer lugar.`,
      shot: "painel",
      crop: page.locator(".sftp"),
      callouts: [
        { target: page.getByLabel("Caminho"), at: "bl", label: "Digite um **caminho** e aperte Enter." },
        { target: grid.locator('[data-name="logs"]'), at: "tr", label: "**Dois cliques** abrem a pasta." },
        { target: page.getByRole("button", { name: "Enviar arquivos" }), at: "bl", label: "**Enviar** arquivos para esta pasta." },
      ],
      notes: [{ kind: "dica", text: "Só **ver** as pastas não altera nada no servidor: abrir, listar e navegar são leitura. Nada é enviado, criado ou apagado sem uma ação sua." }, { kind: "dica", text: "**Ordenar e achar rápido:** clique no título de uma coluna (**Nome**, **Tamanho**, **Modificado**, **Permissões**) para ordenar; clique de novo para **inverter** (a seta mostra a direção). As **pastas ficam sempre primeiro**, e a escolha é **lembrada**. Em pastas grandes, **digite o começo do nome** para ir direto ao item (sem diferenciar maiúsculas; a mesma letra de novo passa ao próximo; uma pausa recomeça a busca)." }],
    });

    await page.evaluate(() => (window as unknown as { __mock: { setOpenPath(p: string): void; setLocalSize(p: string, n: number): void } }).__mock.setOpenPath("/home/usuario/relatorio-mensal.pdf"));
    await page.evaluate(() => (window as unknown as { __mock: { setLocalSize(p: string, n: number): void } }).__mock.setLocalSize("/home/usuario/relatorio-mensal.pdf", 2_621_440));
    await page.getByRole("button", { name: "Enviar arquivos" }).click();
    await expect(page.getByLabel("Transferências").locator(".sftp-transfer[data-status=done]")).toHaveCount(1);
    await m.step(page, {
      title: "Enviar e baixar",
      text: `**Enviar** abre o seletor de arquivos do seu computador (dá para escolher **vários**). Para **baixar**, selecione os arquivos (**Ctrl** ou **Shift** para vários), clique em **Baixar** e escolha a pasta de destino. Cada transferência aparece embaixo com **barra de progresso** e um botão para **cancelar**; uma transferência cancelada ou com erro **não deixa arquivo pela metade**.`,
      shot: "transferencias",
      crop: page.locator(".sftp"),
      callouts: [{ target: page.getByLabel("Transferências"), at: "tl", label: "Progresso de cada transferência." }],
      notes: [
        { kind: "atencao", text: "Se o arquivo já existir no destino, o aplicativo **pergunta** antes de substituir; nunca sobrescreve em silêncio." },
        { kind: "dica", text: "Esta **lista** baixa **arquivos**. Para copiar **pastas inteiras**, ou copiar **entre dois servidores**, troque para a visão **Dois painéis** (botão no topo do painel; veja o próximo capítulo)." },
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
  },
};
export default chapter;
