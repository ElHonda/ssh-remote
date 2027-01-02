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

    await left.getByRole("button", { name: "Pasta acima" }).click();
    await expect(left.getByLabel("Caminho")).toHaveValue("/home/usuario");
    await left.locator('[data-name="Documentos"]').dblclick();
    await expect(left.getByLabel("Caminho")).toHaveValue("/home/usuario/Documentos");
    // Espera o caminho MUDAR: o padrão abaixo também aceita o caminho de antes do clique, e num computador mais lento
    // (o CI) o script seguia adiante com o valor antigo e procurava «app» numa listagem que já tinha subido.
    const before = await right.getByLabel("Caminho").inputValue();
    await right.getByRole("button", { name: "Pasta acima" }).click();
    await expect(right.getByLabel("Caminho")).not.toHaveValue(before);
    await expect(right.getByLabel("Caminho")).toHaveValue(/^\/home(\/deploy)?$/);
    if ((await right.getByLabel("Caminho").inputValue()) === "/home") await right.locator('[data-name="deploy"]').dblclick();
    await expect(right.getByLabel("Caminho")).toHaveValue("/home/deploy");
    await right.locator('[data-name="app"]').dblclick();
    await expect(right.getByLabel("Caminho")).toHaveValue("/home/deploy/app");
    await page.getByRole("button", { name: /Sincronizar →/ }).click();
    const syncing = page.getByRole("dialog", { name: "Sincronizar pastas" });
    await expect(syncing.getByRole("status").first()).toContainText("novos");
    await m.step(page, {
      title: "Sincronizar pastas",
      text: `**Sincronizar →** (ou **← Sincronizar**) compara a **pasta aberta de um lado** com a do outro e mostra uma **prévia**: quantos arquivos são **novos**, **alterados** (tamanho diferente) ou **mais novos** (mesmo tamanho e data posterior), o tamanho total e a lista. Só ao clicar em **Copiar** o aplicativo copia o que falta, criando as pastas necessárias. Depois disso, sincronizar de novo diz **Nada a copiar**.`,
      shot: "sincronizar",
      crop: syncing,
      callouts: [{ target: syncing.getByRole("button", { name: /Copiar \d+ arquivos/ }), at: "tl", label: "Só aqui algo é copiado." }],
      notes: [{ kind: "atencao", text: "A sincronização **nunca apaga** nada no destino: o que só existe lá fica como está. Mas ela **substitui** um arquivo que exista nos dois lados com **tamanho diferente**, **mesmo que o do destino seja mais novo**; com o mesmo tamanho, só copia se o da origem for mais recente. Confira a prévia antes de copiar. É de **uma via** (da pasta de origem para a de destino); para o outro sentido, use o outro botão." }],
    });
    await syncing.getByRole("button", { name: "Cancelar" }).click();

    await left.locator('[data-name="relatorio.pdf"]').click();
    await expect(page.getByRole("button", { name: /Mover para a direita/ })).toBeVisible();
    await m.step(page, {
      title: "Mover (F6)",
      text: `**Mover para a direita/esquerda** (ou **F6**, no painel ativo) leva a seleção para o outro lado. **Na mesma conexão** (ou no mesmo computador) é só mudar o item de pasta, **sem copiar nada**. **Entre origens diferentes**, o aplicativo **pede confirmação**, copia e **só apaga o original depois de copiar por inteiro**; se algo ficar de fora (por exemplo, ao pular um que já existia), o original **é mantido**.`,
      shot: "mover",
      crop: page.locator(".commander"),
      callouts: [{ target: page.getByRole("button", { name: /Mover para a direita/ }), at: "bl", label: "Mover (F6): na mesma origem só renomeia de pasta." }],
      notes: [{ kind: "dica", text: "Se o destino já tem um item com o mesmo nome, mover **pergunta** antes de **substituir** (substituir apaga o que estava lá). Mover uma pasta para dentro dela mesma é recusado." }],
    });
  },
};
export default chapter;
