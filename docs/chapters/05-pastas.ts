import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { labeled, modal, ready, rowAction, statusBar, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "pastas",
  title: "Organizando com pastas",
  intro: `Pastas agrupam conexões parecidas (por ambiente, cliente ou projeto). Você pode criar pastas dentro de pastas, arrastar itens entre elas e filtrar tudo pela busca.`,
  async run(m) {
    const page = await m.open(labSeed(), { width: 1280, height: 900 });
    await ready(page);

    await page.getByTitle("Nova pasta").click();
    const dlg = modal(page);
    await expect(dlg.getByRole("heading", { name: "Nova pasta" })).toBeVisible();
    await labeled(dlg, "Nome").fill("Backup");
    await m.step(page, {
      title: "Criando uma pasta",
      text: `Clique em **Nova pasta** (o ícone de pasta com **+**), dê um nome e escolha onde ela fica: na raiz ou dentro de outra pasta. A seção **Padrões da pasta** é opcional e está explicada no capítulo sobre herança.`,
      shot: "nova-pasta",
      crop: dlg,
      callouts: [
        { target: labeled(dlg, "Nome"), label: "**Nome** da pasta." },
        { target: dlg.locator("label", { hasText: "Pasta" }).locator("select").first(), label: "**Pasta pai**: deixe em “(raiz)” para criar no topo." },
        { target: dlg.locator(".defaults-box"), label: "**Padrões da pasta** (opcional): valores que as conexões de dentro podem herdar." },
      ],
    });
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(treeRow(page, "Backup")).toBeVisible();

    await treeRow(page, "bastiao").dragTo(treeRow(page, "Backup"));
    await expect(statusBar(page)).toBeVisible();
    // A conexão agora está dentro da pasta (o disco simulado reflete o que o app gravou).
    await expect.poll(async () => page.evaluate(() => {
      const f = (window as unknown as { __mock: { disk(): { roots: { name: string; children?: { name: string }[] }[] } } }).__mock.disk().roots.find((r) => r.name === "Backup");
      return f?.children?.map((c) => c.name) ?? [];
    })).toContain("bastiao");
    await m.step(page, {
      title: "Movendo conexões e pastas",
      text: `**Arraste** uma conexão (ou uma pasta inteira) e solte sobre a pasta de destino. A ordem e o aninhamento são gravados na hora. Uma pasta não pode ser colocada dentro dela mesma.`,
      shot: "arrastar",
      crop: [treeRow(page, "Produção"), treeRow(page, "servidor-antigo")],
      callouts: [{ target: treeRow(page, "Backup"), at: "tr", label: "A conexão **bastiao** foi movida para dentro da pasta **Backup**." }],
      notes: [{ kind: "dica", text: "Também dá para mudar a pasta pelo botão **Editar**: o campo **Pasta** do diálogo move o item." }],
    });

    await page.getByPlaceholder("Buscar ou conectar (user@host:porta)").fill("web");
    await expect(treeRow(page, "web-01")).toBeVisible();
    await expect(treeRow(page, "db-01")).toBeHidden();
    await m.step(page, {
      title: "Filtrando pela busca",
      text: `Digite parte do **nome** ou do **host** no campo de busca: a árvore mostra só o que combina. Apague o texto (ou clique no **×**) para ver tudo de novo.`,
      shot: "busca",
      crop: [page.locator(".search"), treeRow(page, "web-02")],
      callouts: [
        { target: page.locator(".search"), label: "Texto digitado na busca." },
        { target: treeRow(page, "web-01"), at: "tr", label: "Só as conexões que combinam aparecem." },
      ],
    });

    // Duplicar: cópia ao lado do original, com a mesma senha do cofre.
    await page.getByPlaceholder("Buscar ou conectar (user@host:porta)").fill("");
    await rowAction(page, "db-01", "Duplicar");
    await expect(treeRow(page, "db-01 (cópia)")).toBeVisible();
    await m.step(page, {
      title: "Duplicando uma conexão ou pasta",
      text: `Clique em **Duplicar** (o ícone de duas folhas na linha) para criar uma **cópia** logo abaixo do original, com o nome “… (cópia)”. É o jeito mais rápido de ter **duas conexões para o mesmo host** (por exemplo, com usuários diferentes): a cópia já leva a **senha salva** do cofre e as demais opções, e você ajusta o que for preciso em **Editar**. Duplicar uma **pasta** copia tudo o que há dentro dela.`,
      shot: "duplicar",
      crop: [treeRow(page, "db-01"), treeRow(page, "db-01 (cópia)")],
      callouts: [
        { target: treeRow(page, "db-01"), at: "tr", label: "A conexão **original**." },
        { target: treeRow(page, "db-01 (cópia)"), at: "tr", label: "A **cópia**, pronta para editar." },
      ],
    });
    await page.getByPlaceholder("Buscar ou conectar (user@host:porta)").fill("");

    await rowAction(page, "servidor-antigo", "Excluir");
    await expect(treeRow(page, "servidor-antigo")).toBeHidden();
    await expect(statusBar(page)).toContainText("excluído");
    await m.step(page, {
      title: "Excluindo",
      text: `Use o botão **Excluir** (lixeira) que aparece ao passar o mouse. O aplicativo pede confirmação; ao excluir uma **pasta**, tudo o que está dentro dela também é excluído (com o cofre aberto, as senhas dessas conexões são apagadas junto).`,
      shot: "excluido",
      crop: [treeRow(page, "Produção"), treeRow(page, "bastiao")],
      notes: [{ kind: "atencao", text: "Excluir não pode ser desfeito. Para só reorganizar, mova o item em vez de excluí-lo." }],
    });
  },
};
export default chapter;
