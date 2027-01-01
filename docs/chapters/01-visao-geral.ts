import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "visao-geral",
  title: "Conhecendo a tela",
  intro: `O SSH Remote reúne todas as suas conexões SSH numa árvore de pastas e abre cada uma em **abas e painéis** que você pode arrastar e dividir. Este capítulo mostra onde fica cada coisa.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);

    await m.step(page, {
      title: "A janela principal",
      text: `À esquerda fica a **barra lateral**, com as suas conexões. À direita fica a **área de sessões**, onde os terminais aparecem. Quando nenhuma sessão está aberta, a área mostra uma dica de como começar.`,
      shot: "janela-principal",
      callouts: [
        { target: page.locator(".brand"), at: "br", label: "Nome do aplicativo e estado do **cofre de senhas** (aberto ou bloqueado)." },
        { target: page.locator(".toolbar"), at: "br", label: "A **barra de ferramentas**: nova conexão, terminal local, nova pasta, importar e exportar conexões, importar do `~/.ssh/config`, alternar o tema, **Preferências** e o menu **Ajuda** (**?**)." },
        { target: page.locator(".search"), label: "Campo de **busca** e de **conexão rápida**." },
        { target: page.locator(".tree"), at: "tr", label: "**Árvore** de pastas e conexões." },
        { target: page.locator(".status"), at: "tr", label: "Barra de **estado**: mostra o resultado das últimas ações." },
        { target: page.locator(".empty h2"), label: "**Área de sessões**: os terminais abertos aparecem aqui." },
      ],
    });

    await m.step(page, {
      title: "Ações de cada item",
      text: `Passe o mouse sobre uma conexão para ver os **três botões rápidos**. Para abrir, basta dar **dois cliques** no nome. Todo o resto (testar, duplicar, excluir, exportar, cor…) fica no **botão direito**, que numa pasta traz também **Abrir todas**.`,
      shot: "acoes-do-item",
      hover: treeRow(page, "web-01"),
      crop: [treeRow(page, "Produção"), treeRow(page, "db-01")],
      callouts: [
        { target: treeRow(page, "web-01").getByTitle("Abrir"), label: "**Abrir** a sessão no terminal." },
        { target: treeRow(page, "web-01").getByTitle("Arquivos (SFTP)"), label: "**Arquivos (SFTP)**: enviar e baixar." },
        { target: treeRow(page, "web-01").getByTitle("Editar"), label: "**Editar** os dados da conexão." },
      ],
      notes: [{ kind: "dica", text: "Uma conexão marcada com **v1** usa SSH-1, que foi removido dos servidores modernos e **não conecta**. Use SSH-2." }],
    });
  },
};
export default chapter;
