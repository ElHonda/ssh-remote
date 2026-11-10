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
      text: `Dê **dois cliques** numa conexão (ou clique em **Conectar** na linha). A sessão abre numa aba e o terminal já fica pronto para digitar. O aplicativo usa a senha do cofre e confere a identidade do servidor automaticamente.`,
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
    await treeRow(page2, "Produção").getByTitle("Abrir todas").click();
    await expect(page2.locator(".dv-tab")).toHaveCount(3);
    await expect(page2.locator(".xterm-rows").first()).toContainText(":~$");
    await m.step(page2, {
      title: "Abrindo uma pasta inteira",
      text: `Clique em **Abrir todas** (o botão ▶ numa pasta) para abrir **todas as conexões dela de uma vez**. Elas se distribuem numa **grade** de painéis do mesmo tamanho, ideal para acompanhar vários servidores lado a lado.`,
      shot: "pasta-em-grade",
      hover: treeRow(page2, "Produção"),
      callouts: [
        { target: treeRow(page2, "Produção").getByTitle("Abrir todas"), label: "**Abrir todas** as conexões da pasta." },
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
  },
};
export default chapter;
