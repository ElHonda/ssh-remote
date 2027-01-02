import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { LAB_ROOTS, conn, folder, labSeed } from "../lib/seeds";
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
      text: `Clique com o **botão direito** na conexão e em **Duplicar** para criar uma **cópia** logo abaixo do original, com o nome “… (cópia)”. É o jeito mais rápido de ter **duas conexões para o mesmo host** (por exemplo, com usuários diferentes): a cópia já leva a **senha salva** do cofre e as demais opções, e você ajusta o que for preciso em **Editar**. Duplicar uma **pasta** copia tudo o que há dentro dela.`,
      shot: "duplicar",
      crop: [treeRow(page, "db-01"), treeRow(page, "db-01 (cópia)")],
      callouts: [
        { target: treeRow(page, "db-01"), at: "tr", label: "A conexão **original**." },
        { target: treeRow(page, "db-01 (cópia)"), at: "tr", label: "A **cópia**, pronta para editar." },
      ],
    });

    // Menu de contexto da pasta e cores.
    await treeRow(page, "Produção").click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
    await m.step(page, {
      title: "Menu de contexto da árvore",
      text: `Clique com o **botão direito** numa conexão ou pasta para ver as ações num só lugar. Na **conexão**: conectar, abrir arquivos (SFTP), testar, duplicar, editar, exportar, **colorir** e excluir. Na **pasta**: abrir todas as conexões dela, **Focar nesta pasta** (veja *Deixando uma pasta em evidência*, mais abaixo), **Nova conexão aqui**, **Nova subpasta aqui** (que já criam o item dentro dela), duplicar, editar, exportar, colorir e excluir.`,
      shot: "menu-contexto",
      callouts: [
        { target: page.getByRole("menuitem", { name: "Nova conexão aqui" }), at: "tr", label: "Cria a conexão **já dentro** desta pasta." },
        { target: page.getByRole("menu").locator(".ctx-colors"), at: "tr", label: "**Cor** do item (veja o próximo passo)." },
      ],
    });
    await page.getByRole("menu").getByRole("radio", { name: "Vermelho" }).click();
    await treeRow(page, "web-01").click({ button: "right" });
    await page.getByRole("menu").getByRole("radio", { name: "Verde" }).click();
    await treeRow(page, "db-01").click({ button: "right" });
    await page.getByRole("menu").getByRole("radio", { name: "Azul" }).click();
    await page.mouse.move(0, 0);
    await expect(treeRow(page, "web-02").locator(".row.inherited")).toHaveCount(1);
    await m.step(page, {
      title: "Colorindo para achar mais rápido",
      text: `Escolha uma **cor** no menu de contexto (ou no campo **Cor** do diálogo de edição). Uma faixa colorida aparece na árvore, uma **bolinha** na aba e uma **faixa** no painel do terminal. A cor de uma **pasta** vale para as conexões de dentro em **Herdar** (faixa mais fina); uma cor **própria** sempre vence. **Nenhuma** deixa o item sem cor, mesmo dentro de pasta colorida; **Herdar** volta a usar a da pasta.`,
      shot: "cores",
      crop: [treeRow(page, "Produção"), treeRow(page, "Homologação")],
      callouts: [
        { target: treeRow(page, "Produção"), at: "tr", label: "Pasta **Produção** em vermelho." },
        { target: treeRow(page, "web-02"), at: "tr", label: "**web-02** herda o vermelho da pasta (faixa mais fina)." },
        { target: treeRow(page, "web-01"), at: "tr", label: "**web-01** tem cor própria (verde) e vence a da pasta." },
      ],
      notes: [{ kind: "dica", text: "As cores são só visuais: não mudam o que a conexão faz. Servem, por exemplo, para marcar **produção** em vermelho e não digitar no servidor errado." }],
    });
    await page.getByPlaceholder("Buscar ou conectar (user@host:porta)").fill("");

    await rowAction(page, "servidor-antigo", "Excluir");
    const confirmDlg = page.getByRole("alertdialog");
    await expect(confirmDlg.getByRole("heading", { name: "Excluir conexão?" })).toBeVisible();
    await m.step(page, {
      title: "Confirmando a exclusão",
      text: `Antes de excluir, o aplicativo mostra o nome do item e **pede confirmação**. O foco começa em **Cancelar**, então um **Enter** distraído não apaga nada. Ao excluir uma **pasta**, a janela informa quantas conexões estão dentro dela.`,
      shot: "confirmar-exclusao",
      crop: confirmDlg,
      callouts: [
        { target: confirmDlg.getByRole("button", { name: "Cancelar" }), at: "tl", label: "**Cancelar**: não exclui nada (também vale **Esc**)." },
        { target: confirmDlg.getByRole("button", { name: "Excluir" }), at: "tl", label: "**Excluir**: remove o item e a senha salva dele." },
      ],
    });
    await confirmDlg.getByRole("button", { name: "Excluir" }).click();
    await expect(treeRow(page, "servidor-antigo")).toBeHidden();
    await expect(statusBar(page)).toContainText("excluído");
    await m.step(page, {
      title: "Excluindo",
      text: `Clique com o **botão direito** no item e escolha **Excluir**. O aplicativo pede confirmação; ao excluir uma **pasta**, tudo o que está dentro dela também é excluído (com o cofre aberto, as senhas dessas conexões são apagadas junto).`,
      shot: "excluido",
      crop: [treeRow(page, "Produção"), treeRow(page, "bastiao")],
      notes: [{ kind: "atencao", text: "Excluir não pode ser desfeito. Para só reorganizar, mova o item em vez de excluí-lo." }],
    });

    // Pasta em evidência: outra página, com uma árvore mais fundo para a trilha ter o que mostrar.
    const clientes = folder({ id: "cli", name: "Clientes" }, [
      folder({ id: "cli-a", name: "Cliente A" }, [
        conn({ id: "cli-a-vpn", name: "a-vpn", host: "10.50.0.1", user: "ana", secret_ref: "bastiao" }),
        folder({ id: "cli-a-front", name: "Frontend" }, [conn({ id: "cli-a-nginx", name: "a-nginx", host: "10.50.0.2", user: "ana", secret_ref: "bastiao" })]),
      ]),
      folder({ id: "cli-b", name: "Cliente B" }, [conn({ id: "cli-b-app", name: "b-app", host: "10.60.0.1", user: "beto", secret_ref: "bastiao" })]),
    ]);
    const page2 = await m.open(labSeed({ roots: [...LAB_ROOTS, clientes] }), { width: 1280, height: 900 });
    await ready(page2);
    await treeRow(page2, "Cliente A").click({ button: "right" });
    await page2.getByRole("menuitem", { name: "Focar nesta pasta", exact: true }).click();
    const bar = page2.getByRole("navigation", { name: "Pasta em evidência" });
    await expect(bar).toBeVisible();
    await expect(treeRow(page2, "Cliente B")).toHaveCount(0);
    await m.step(page2, {
      title: "Deixando uma pasta em evidência",
      text: `Com muitas pastas, a árvore fica grande. Clique com o **botão direito** numa pasta e escolha **Focar nesta pasta** (ou selecione a pasta e aperte **Alt+→**): a barra lateral passa a mostrar **só o que há dentro dela**. A busca também procura só ali, e uma conexão ou pasta nova cai dentro da pasta em evidência.\n\nAcima da árvore aparece a **trilha** (**Todas › Clientes › Cliente A**). Clique em qualquer trecho para voltar até ele, no botão **↑** (ou **Alt+←**) para subir um nível, ou em **Todas** para ver tudo de novo.`,
      shot: "em-evidencia",
      crop: [bar, treeRow(page2, "a-vpn")],
      callouts: [
        { target: bar.getByRole("button", { name: "Subir um nível" }), at: "tr", label: "**Subir um nível**." },
        { target: bar.getByRole("button", { name: "Todas" }), at: "br", label: "**Todas**: volta a ver todas as pastas." },
      ],
      notes: [
        { kind: "dica", text: "Para tirar um item da pasta em evidência, **arraste-o** para um trecho da trilha (por exemplo, **Todas**)." },
        { kind: "dica", text: "É só um jeito de **ver** a árvore, neste computador: não muda as conexões salvas nem o que é sincronizado. O aplicativo lembra a pasta em evidência da próxima vez que abrir." },
      ],
    });
  },
};
export default chapter;
