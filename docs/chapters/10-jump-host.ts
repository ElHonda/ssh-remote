import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { field, labeled, modal, ready } from "../lib/actions";

const chapter: Chapter = {
  id: "jump-host",
  title: "Servidores atrás de um bastião (jump host)",
  intro: `Alguns servidores só podem ser alcançados passando por outro, o **bastião** (ou *jump host*). O aplicativo faz esse caminho sozinho: você escolhe o bastião e abre a sessão como qualquer outra.`,
  async run(m) {
    const page = await m.open(labSeed(), { width: 1280, height: 1000 });
    await ready(page);
    await page.getByTitle("Nova conexão").click();
    const dlg = modal(page);
    await expect(dlg.getByRole("heading", { name: "Nova conexão" })).toBeVisible();
    await labeled(dlg, "Nome").fill("interno-01");
    await labeled(dlg, "Host").fill("10.60.0.4");
    await field(dlg, "Usuário").fill("suporte");
    await field(dlg, "Jump host").selectOption("bastiao");
    await m.step(page, {
      title: "Escolhendo o bastião",
      text: `No diálogo da conexão, em **Jump host**, escolha **outra conexão já cadastrada** para ser o caminho. O endereço do servidor final (aqui, \`10.60.0.4\`) é resolvido **a partir do bastião**, então pode ser um endereço que só existe na rede interna.`,
      shot: "escolher",
      crop: dlg,
      callouts: [
        { target: field(dlg, "Jump host"), label: "A conexão **bastiao** será o caminho até o servidor." },
        { target: labeled(dlg, "Host"), label: "Endereço do servidor final, visto de dentro da rede do bastião." },
      ],
      notes: [{ kind: "dica", text: "Também dá para **encadear** vários saltos (o bastião pode ter o seu próprio jump host) e definir o jump host **na pasta**, para que todas as conexões dela passem por ele (capítulo anterior)." }],
    });
    await dlg.getByRole("button", { name: "Cancelar" }).click();

    await m.step(page, {
      title: "Como funciona, e o que é verificado",
      text: `Ao abrir a sessão, o aplicativo conecta ao bastião, autentica nele e, por dentro dessa conexão, conecta ao servidor final. Cada salto usa as **próprias credenciais**.

A **identidade de cada servidor é conferida separadamente**: se a chave de qualquer um dos saltos for desconhecida ou tiver mudado, a conexão é interrompida **antes** de qualquer senha ser enviada àquele servidor.`,
      notes: [
        { kind: "atencao", text: "Se o bastião cair, as sessões que passam por ele também caem. Com **reconexão automática**, o aplicativo refaz o caminho inteiro." },
        { kind: "atencao", text: "O aplicativo detecta ciclos (A passa por B, que passa por A) e limita a cadeia a 8 saltos, avisando em vez de ficar tentando." },
      ],
    });
  },
};
export default chapter;
