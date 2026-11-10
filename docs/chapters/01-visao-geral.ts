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
        { target: page.locator(".toolbar"), at: "br", label: "Botões para **nova conexão**, **nova pasta**, **importar do mRemoteNG** e, à direita, o menu **Ajuda** (**?**)." },
        { target: page.locator(".search"), label: "Campo de **busca** e de **conexão rápida**." },
        { target: page.locator(".tree"), at: "tr", label: "**Árvore** de pastas e conexões." },
        { target: page.locator(".status"), at: "tr", label: "Barra de **estado**: mostra o resultado das últimas ações." },
        { target: page.locator(".empty h2"), label: "**Área de sessões**: os terminais abertos aparecem aqui." },
      ],
    });

    await m.step(page, {
      title: "Ações de cada item",
      text: `Passe o mouse sobre uma conexão ou pasta para ver as ações. Para abrir, basta dar **dois cliques** no nome.`,
      shot: "acoes-do-item",
      hover: treeRow(page, "web-01"),
      crop: [treeRow(page, "Produção"), treeRow(page, "db-01")],
      callouts: [
        { target: treeRow(page, "web-01").getByTitle("Conectar"), label: "**Conectar**: abre a sessão (numa pasta, abre todas as conexões dela)." },
        { target: treeRow(page, "web-01").getByTitle("Testar (só autentica)"), label: "**Testar**: só confere se consegue autenticar; não executa nenhum comando no servidor." },
        { target: treeRow(page, "web-01").getByTitle("Editar"), label: "**Editar** os dados da conexão." },
        { target: treeRow(page, "web-01").getByTitle("Excluir"), label: "**Excluir** (pede confirmação)." },
      ],
      notes: [{ kind: "dica", text: "Uma conexão marcada com **v1** usa SSH-1, que foi removido dos servidores modernos e **não conecta**. Use SSH-2." }],
    });
  },
};
export default chapter;
