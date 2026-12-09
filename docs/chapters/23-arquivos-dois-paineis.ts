import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "arquivos-dois-paineis",
  title: "Arquivos em dois painéis (estilo WinSCP)",
  intro: `Além da lista simples, há uma **visão em dois painéis**, como a do WinSCP: **este computador de um lado e um servidor do outro**, ou **dois servidores lado a lado**. Você **copia** arquivos e **pastas inteiras** de um lado para o outro, inclusive **de um servidor para outro**, sem baixar nada à mão.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await page.evaluate(() => (window as unknown as { __mock: { setTransferDelay(n: number): void } }).__mock.setTransferDelay(5));
    await treeRow(page, "web-01").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Abrir arquivos (SFTP)" }).click();
    await page.getByRole("radio", { name: "Dois painéis" }).click();
    const left = page.getByRole("region", { name: /Painel esquerdo/ });
    const right = page.getByRole("region", { name: /Painel direito/ });
    await expect(left.getByRole("grid", { name: "Arquivos" })).toBeVisible();
    await expect(right.getByRole("grid", { name: "Arquivos" })).toBeVisible();
    await m.step(page, {
      title: "Abrindo a visão em dois painéis",
      text: `Abra o painel de arquivos pelo caminho de sempre (**botão direito** na conexão, **Abrir arquivos (SFTP)**) e, na barra do topo, troque **Lista** por **Dois painéis**. É a **mesma aba** e a mesma conexão; dá para voltar à lista quando quiser, e o aplicativo **lembra a última visão** escolhida para abrir a próxima aba do mesmo jeito. À **esquerda** fica **este computador** e à **direita** a conexão. O seletor no topo de cada painel troca a **origem**: **Este computador** ou **qualquer conexão**. `,
      shot: "paineis",
      crop: page.locator(".commander"),
      callouts: [
        { target: page.getByRole("radiogroup", { name: "Visão dos arquivos" }), at: "br", label: "Troque a **visão** (Lista ou Dois painéis)." },
        { target: left.getByLabel(/Origem do painel/), at: "bl", label: "Troque a **origem** de cada lado." },
        { target: page.getByRole("button", { name: /Copiar para a direita/ }), at: "br", label: "**Copiar** a seleção para o outro lado." },
      ],
      notes: [{ kind: "dica", text: "Cada lado navega por conta própria (duplo clique, trilha, **Backspace**, campo de caminho). No Windows, a **trilha** começa em **Unidades** para trocar de disco." }, { kind: "dica", text: "Cada lado tem as **colunas ordenáveis** (clique no título; de novo inverte) e a **busca por digitação** (digite o começo do nome para ir ao item), como na lista simples." }],
    });

    await left.locator('[data-name="Documentos"]').dblclick();
    await left.locator('[data-name="contratos"]').click();
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    await expect(page.getByLabel("Transferências").locator(".sftp-transfer[data-status=done]")).toHaveCount(1);
    await m.step(page, {
      title: "Copiar arquivos e pastas",
      text: `Selecione o que quer copiar (**Ctrl** ou **Shift** para vários) e use **Copiar para a direita/esquerda**, a tecla **F5** (copia do painel que está ativo, com a borda azul) ou **arraste** os itens de um lado para o outro. **Pastas** vão inteiras, com tudo dentro. Cada cópia aparece embaixo com **progresso**, quantos arquivos faltam e um botão para **cancelar**.`,
      shot: "copiar",
      crop: page.locator(".commander"),
      callouts: [{ target: page.getByLabel("Transferências"), at: "tl", label: "Progresso de cada cópia." }],
      notes: [{ kind: "atencao", text: "Copiar de um **servidor para outro** passa pelo seu computador (os dados descem de um e sobem no outro). Em arquivos grandes, a velocidade é a da sua conexão." }],
    });

    await left.locator('[data-name="contratos"]').click();
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    const ask = page.getByRole("dialog", { name: "Já existe" });
    await expect(ask).toBeVisible();
    await m.step(page, {
      title: "Quando o destino já tem o item",
      text: `Se algo **já existe** no destino, o aplicativo **pergunta** antes de mexer: **Substituir** (apaga o conteúdo atual dos arquivos repetidos), **Pular os que já existem** (copia só o que falta) ou **Cancelar**. Nada é sobrescrito em silêncio.`,
      shot: "conflito",
      crop: ask,
      callouts: [{ target: ask.getByRole("button", { name: "Pular os que já existem" }), at: "tl", label: "Copia só o que **falta**." }],
      notes: [{ kind: "dica", text: "Os painéis também **renomeiam** (**F2**), criam pasta (**F7**) e **apagam** (**Delete**, sempre com confirmação e dizendo se é neste computador ou no servidor). Uma cópia cancelada ou com erro **não deixa arquivo pela metade**." }],
    });
    await ask.getByRole("button", { name: "Cancelar" }).click();
  },
};
export default chapter;
