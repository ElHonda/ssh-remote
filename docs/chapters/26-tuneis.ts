import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "tuneis",
  title: "Túneis (port forwarding)",
  intro: `Precisa acessar um banco de dados, um painel web ou outro serviço que só o servidor enxerga? Um **túnel** leva uma porta do **seu computador** até lá, pela própria conexão SSH. Os túneis ficam salvos **na conexão**, abrem **junto com a sessão** e fecham quando ela termina. O aplicativo **não executa nada no servidor**: só abre os canais do SSH.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await treeRow(page, "web-01").hover();
    await treeRow(page, "web-01").getByTitle("Editar").click();
    const dlg = page.locator(".modal").first();
    await dlg.getByRole("tab", { name: "Túneis" }).click();

    const add = async (i: number, kind: "Local" | "SOCKS5", port: string, host = "", dest = "") => {
      await dlg.getByRole("button", { name: "Adicionar túnel" }).click();
      const row = dlg.getByRole("group", { name: `Túnel ${i}` });
      await row.getByLabel("Tipo do túnel").selectOption(kind === "Local" ? "local" : "dynamic");
      await row.getByLabel("Porta local").fill(port);
      if (kind === "Local") {
        await row.getByLabel("Host de destino").fill(host);
        await row.getByLabel("Porta de destino").fill(dest);
      }
    };
    await add(1, "Local", "5433", "db.interno", "5432");
    await add(2, "SOCKS5", "1080");
    await m.step(page, {
      title: "Criando túneis",
      text: `No formulário da conexão, abra a aba **Túneis** e use **Adicionar túnel**. Em **Local**, preencha o **endereço do serviço** (como o **servidor** o enxerga, por exemplo \`db.interno\`, ou \`127.0.0.1\` para algo que roda no próprio servidor), a **porta neste computador** e a **porta do serviço**: o banco \`db.interno:5432\` passa a aparecer em \`127.0.0.1:5433\`. Um resumo embaixo de cada túnel confirma o caminho. O tipo **SOCKS5** cria um **proxy local**: configure o navegador para usá-lo e o tráfego sai pelo servidor.`,
      shot: "criar",
      crop: dlg,
      callouts: [
        { target: dlg.getByRole("group", { name: "Túnel 1" }), at: "tl", label: "Local: porta daqui → host:porta visto pelo servidor." },
        { target: dlg.getByRole("group", { name: "Túnel 2" }), at: "bl", label: "SOCKS5: proxy em 127.0.0.1 que sai pelo servidor." },
      ],
      notes: [
        { kind: "atencao", text: "Os túneis escutam **só em 127.0.0.1**: outras máquinas da rede **não** conseguem usá-los. A **porta local** precisa estar livre e **não pode se repetir** na mesma conexão." },
        { kind: "dica", text: "Túneis **não são herdados** das pastas e **não vêm** das importações (JSON, mRemoteNG, ssh_config): cada conexão guarda os seus." },
      ],
    });
    await dlg.getByRole("button", { name: "Salvar" }).click();

    await openSession(page, "web-01");
    const badge = page.locator(".fwd-badge");
    await expect(badge).toHaveText(/2\/2/);
    await m.step(page, {
      title: "Túneis ativos",
      text: `Ao conectar, o painel mostra o selo **⇄ 2/2**: quantos túneis conseguiram escutar, do total. Passe o mouse para ver a lista. Se uma porta já estiver em uso, o selo fica **vermelho** e o aviso diz qual túnel falhou; **os outros continuam funcionando**. Ao **reconectar**, os túneis abrem de novo.`,
      shot: "ativos",
      crop: page.locator(".pane").first(),
      callouts: [{ target: badge, at: "bl", label: "Túneis escutando / total. O mouse mostra cada um." }],
      notes: [{ kind: "dica", text: "Fechar a sessão (ou perder a conexão) **fecha os túneis**; as conexões que passavam por eles são encerradas." }],
    });
  },
};
export default chapter;
