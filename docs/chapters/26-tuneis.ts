import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "tuneis",
  title: "Túneis (port forwarding)",
  intro: `Precisa acessar um banco de dados, um painel web ou outro serviço que só o servidor enxerga? Um **túnel** leva uma porta do **seu computador** até lá, pela própria conexão SSH. Os túneis ficam salvos **na conexão**, abrem **junto com a sessão** e fecham quando ela termina (os **remotos** só abrem quando você pedir). O aplicativo **não executa nada no servidor**: só abre os canais do SSH.`,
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
      text: `Ao conectar, o painel mostra o selo **⇄ 2/2**: quantos túneis conseguiram escutar, do total. **Clique no selo** para abrir a lista (ou passe o mouse para ver um resumo). Se uma porta já estiver em uso, o selo fica **vermelho** e o aviso diz qual túnel falhou; **os outros continuam funcionando**. Ao **reconectar**, os túneis abrem de novo.`,
      shot: "ativos",
      crop: page.locator(".pane").first(),
      callouts: [{ target: badge, at: "bl", label: "Túneis escutando / total. O mouse mostra cada um." }],
      notes: [{ kind: "dica", text: "Fechar a sessão (ou perder a conexão) **fecha os túneis**; as conexões que passavam por eles são encerradas." }],
    });

    await badge.click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    await expect(panel).toBeVisible();
    await panel.getByRole("button", { name: /Fechar o túnel SOCKS5/ }).click();
    await expect(panel.locator("li").nth(1)).toHaveAttribute("data-state", "closed");
    await m.step(page, {
      title: "A lista de túneis: fechar e reabrir",
      text: `Clicar no selo abre a **lista de túneis da sessão**, com o **estado** de cada um (*Escutando*, *Fechado* ou o **erro**, como porta em uso). **Fechar** solta a porta e **derruba as conexões em andamento** daquele túnel, sem encerrar a sessão nem mexer nos outros; **Reabrir** o liga de novo (se a porta continuar ocupada, o erro volta). **Esc** fecha a lista.`,
      shot: "lista",
      crop: page.locator(".pane").first(),
      callouts: [
        { target: panel.locator("li").first(), at: "tl", label: "Um túnel escutando (**Fechar**); o fechado mostra **Reabrir**." },
      ],
      notes: [{ kind: "dica", text: "Fechar um túnel aqui vale só para esta sessão: o túnel continua **salvo na conexão** e volta a abrir na próxima vez que você conectar." }],
    });

    await panel.getByLabel("Tipo do novo túnel").selectOption("local");
    await panel.getByLabel("Porta neste computador").fill("8081");
    await panel.getByLabel("Endereço do serviço").fill("api.interno");
    await panel.getByLabel("Porta do serviço").fill("8000");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.locator("li").nth(2)).toContainText("avulso");
    await m.step(page, {
      title: "Túnel avulso: abrir na hora, sem salvar",
      text: `No fim da lista, **Novo túnel** abre um túnel **agora**, na sessão em andamento, sem mexer na conexão: escolha **Local** ou **SOCKS5**, a **porta neste computador** e, no Local, o **endereço e a porta do serviço** (como o servidor os enxerga). A lista mostra o túnel como **avulso**. Sem nenhum túnel salvo, a lista abre pelo menu do botão direito do terminal, em **Túneis desta sessão…**.`,
      shot: "avulso",
      crop: page.locator(".pane").first(),
      callouts: [
        { target: panel.getByRole("button", { name: "Abrir túnel" }), at: "tl", label: "**Abrir túnel**: vale só para esta sessão." },
        { target: panel.getByRole("button", { name: /Salvar na conexão/ }).first(), at: "tl", label: "**Salvar** grava o túnel na conexão." },
      ],
      notes: [
        { kind: "atencao", text: "Um túnel **avulso some** quando a sessão acaba ou **reconecta** (o app só reabre sozinho os túneis **salvos**). Use **Salvar** para guardá-lo na conexão." },
        { kind: "dica", text: "Uma porta já usada por outro túnel da sessão é recusada no formulário; se o sistema já a usa, o túnel aparece na lista com o erro, e **Reabrir** tenta de novo." },
      ],
    });

    // Túnel remoto (-R): o servidor escuta e leva a um destino daqui.
    await panel.getByLabel("Tipo do novo túnel").selectOption("remote");
    await panel.getByLabel("Endereço de escuta no servidor").fill("127.0.0.1");
    await panel.getByLabel("Porta no servidor").fill("9000");
    await panel.getByLabel("Destino neste computador").fill("localhost");
    await panel.getByLabel("Porta do destino").fill("3000");
    await m.step(page, {
      title: "Túnel remoto (-R): o caminho inverso",
      text: `O **Remoto** faz o contrário: é o **servidor** que passa a escutar uma porta e **leva cada conexão a um destino do seu computador**, por exemplo, para o servidor acessar um sistema que roda na sua máquina em \`localhost:3000\`. Escolha **Remoto**, o **endereço de escuta no servidor** (vazio ou \`127.0.0.1\` = só o próprio servidor; \`0.0.0.0\` = todas as interfaces), a **porta no servidor** e o **destino neste computador**. Quem conectar nesse endereço:porta **do servidor** chega no destino **daqui**.`,
      shot: "remoto",
      crop: page.locator(".pane").first(),
      callouts: [
        { target: panel.getByLabel("Tipo do novo túnel"), at: "tl", label: "**Remoto**: o servidor escuta." },
        { target: panel.getByLabel("Endereço de escuta no servidor"), at: "tl", label: "Onde o **servidor** escuta (\`127.0.0.1\` ou \`0.0.0.0\`)." },
        { target: panel.getByLabel("Porta no servidor"), at: "tl", label: "A porta que o **servidor** vai abrir." },
      ],
      notes: [
        { kind: "atencao", text: "O túnel remoto **muda o servidor** (ele passa a escutar uma porta) e deixa quem alcança essa escuta **chegar ao destino a partir do seu computador**. Por isso ele **nunca abre sozinho**: os remotos salvos na conexão ficam **fechados** até você clicar em **Abrir** na lista, e o aplicativo **pergunta antes** se o destino não for este computador (`localhost`) ou se a escuta não for só localhost (`0.0.0.0`, IP…). Use só com servidores em que você confia." },
        { kind: "dica", text: "O servidor precisa permitir o encaminhamento remoto (`AllowTcpForwarding`, ligado por padrão). Escuta fora de localhost (`0.0.0.0` ou o IP da máquina) só funciona com `GatewayPorts clientspecified` (ou `yes`) no sshd: **sem isso o servidor ignora o endereço e escuta só em localhost**. Com um **IP específico** o aplicativo confere pelo próprio túnel e, se o servidor não escuta ali, fecha o túnel e mostra o motivo; com `0.0.0.0` ele não tem como saber (o endereço da máquina é desconhecido) e o túnel abre com o aviso. Se a porta já estiver em uso ou ele recusar, a lista mostra o erro. A porta do servidor é independente das portas daqui: um remoto e um local podem usar o mesmo número." },
      ],
    });
  },
};
export default chapter;
