import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { ready, statusBar, treeRow } from "../lib/actions";

type Mock = { __mock: { setOpenPath(p: string): void; setSavePath(p: string): void } };

const chapter: Chapter = {
  id: "exportar",
  title: "Exportar e importar as suas conexões",
  intro: `Para fazer **backup** ou levar as suas conexões a outro computador, exporte-as para um arquivo. O arquivo guarda a **árvore de pastas, os endereços, usuários, chaves, jump hosts, cores e configurações**. As **senhas não vão no arquivo**, de propósito.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);

    const exportBtn = page.getByRole("button", { name: "Exportar conexões" });
    await exportBtn.click();
    await expect(statusBar(page)).toContainText("Exportado: 6 conexões em 2 pastas, sem senhas");
    await m.step(page, {
      title: "Exportando tudo",
      text: `Clique em **Exportar conexões** (a seta para baixo, na barra de ferramentas), escolha onde salvar e pronto: o arquivo é um JSON legível. A barra de status confirma quantas conexões e pastas foram exportadas.`,
      shot: "exportar",
      crop: [page.locator(".toolbar"), page.locator(".status")],
      callouts: [
        { target: exportBtn, at: "bl", label: "**Exportar conexões**." },
        { target: page.locator(".status .text"), at: "tr", label: "Resultado: sempre **sem senhas**." },
      ],
      notes: [
        { kind: "atencao", text: "As **senhas ficam de fora** porque o arquivo pode ser enviado, guardado em nuvem ou aberto por outra pessoa. Depois de importar em outro computador, informe a senha de cada conexão em **Editar** (ou herde de uma pasta)." },
        { kind: "dica", text: "Para exportar **só uma pasta** (ou uma conexão), clique nela com o botão direito e escolha **Exportar…**." },
      ],
    });

    await treeRow(page, "Produção").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Exportar…" })).toBeVisible();
    await m.step(page, {
      title: "Exportando só uma pasta",
      text: `No menu de contexto de uma **pasta** ou **conexão**, **Exportar…** leva só aquele item e tudo o que há dentro dele. Serve para compartilhar um ambiente com a equipe.`,
      shot: "exportar-pasta",
      callouts: [{ target: page.getByRole("menuitem", { name: "Exportar…" }), at: "tr", label: "Exporta a pasta **Produção** e as conexões dela." }],
    });
    await page.keyboard.press("Escape");

    // Ida e volta: apaga uma conexão e importa o arquivo.
    await treeRow(page, "bastiao").hover();
    await treeRow(page, "bastiao").getByTitle("Excluir").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Excluir" }).click();
    await expect(treeRow(page, "bastiao")).toBeHidden();
    await page.evaluate(() => (window as unknown as Mock).__mock.setOpenPath("/home/usuario/conexoes.json"));
    await page.getByTitle("Importar do mRemoteNG").click();
    const dlg = page.getByRole("dialog", { name: "Importar conexões do SSH Remote" });
    await expect(dlg).toBeVisible();
    await m.step(page, {
      title: "Importando o arquivo de volta",
      text: `O botão **Importar** (o mesmo do mRemoteNG) reconhece o arquivo exportado pelo aplicativo e mostra a **prévia**: aqui, só a conexão que você apagou é **nova**; o resto **já existe** e não é duplicado. Como o arquivo não tem senhas, o aplicativo avisa que elas devem ser informadas depois.`,
      shot: "importar",
      crop: dlg,
      callouts: [
        { target: dlg.getByText("As senhas não vêm no arquivo"), at: "tl", label: "Lembrete: as senhas não estão no arquivo." },
        { target: dlg.getByRole("button", { name: "Importar", exact: true }), at: "tl", label: "Traz de volta só o que falta." },
      ],
    });
    await dlg.getByRole("button", { name: "Importar", exact: true }).click();
    await expect(treeRow(page, "bastiao")).toBeVisible();
  },
};
export default chapter;
