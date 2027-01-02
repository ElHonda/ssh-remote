import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready, typeCommand } from "../lib/actions";

type MockWindow = { __mock: { drop(id?: string): void; blackout(on: boolean): void } };

const chapter: Chapter = {
  id: "reconexao",
  title: "Quedas e reconexão",
  intro: `Redes falham e servidores reiniciam. Quando uma sessão cai, o aplicativo avisa o motivo e oferece reconectar, **sem perder o histórico** da tela. Para conexões importantes, ele pode reconectar sozinho.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await openSession(page, "hml-app");
    await typeCommand(page, "uptime", "up 41 days");

    await page.evaluate(() => (window as unknown as MockWindow).__mock.drop("hml-app"));
    await expect(page.locator(".session-bar")).toContainText("Sem conexão");
    await m.step(page, {
      title: "Quando a conexão cai",
      text: `Se a rede cair ou o servidor reiniciar, uma **faixa** aparece sobre o terminal com o motivo. O que já estava na tela continua visível. Clique em **Reconectar** (ou aperte **Enter** no terminal) para tentar de novo.`,
      shot: "faixa-queda",
      callouts: [
        { target: page.locator(".session-bar .msg"), at: "tl", label: "O **motivo** da queda." },
        { target: page.getByRole("button", { name: "Reconectar" }), label: "**Reconectar** agora." },
        { target: page.locator(".session-bar").getByTitle("Fechar esta aba"), label: "Fecha a aba." },
      ],
    });

    await page.getByRole("button", { name: "Reconectar" }).click();
    await expect(page.locator(".session-bar")).toBeHidden();
    await expect(page.locator(".xterm-rows").last()).toContainText("[reconectado]");
    await m.step(page, {
      title: "Reconectado",
      text: `Ao reconectar, a nova sessão abre **na mesma aba**, logo abaixo do histórico, com o aviso **[reconectado]** em verde. A faixa some.`,
      shot: "reconectado",
      callouts: [{ target: page.locator(".xterm").last(), at: "tr", label: "O histórico anterior permanece; a nova sessão começa depois do aviso." }],
    });

    await page.evaluate(() => (window as unknown as MockWindow).__mock.blackout(true));
    await page.evaluate(() => (window as unknown as MockWindow).__mock.drop("hml-app"));
    await expect(page.locator(".session-bar")).toContainText("Sem conexão");
    await page.getByRole("button", { name: "Reconectar" }).click();
    await expect(page.locator(".session-bar")).toContainText("Connection refused");
    await m.step(page, {
      title: "Quando o servidor ainda não voltou",
      text: `Se o servidor continuar fora do ar, a tentativa falha e a faixa mostra o motivo (aqui, *Connection refused*). Você pode tentar de novo quantas vezes quiser.`,
      shot: "ainda-fora",
      callouts: [{ target: page.locator(".session-bar .msg"), label: "O erro da última tentativa." }],
    });
    await page.evaluate(() => (window as unknown as MockWindow).__mock.blackout(false));

    // Reconexão automática: a pasta Produção liga a opção para as suas conexões.
    const auto = await m.open(labSeed());
    await ready(auto);
    await openSession(auto, "web-01");
    await auto.clock.install({ time: new Date("2026-11-09T14:00:00-03:00") });
    await auto.evaluate(() => (window as unknown as MockWindow).__mock.drop("web-01"));
    await expect(auto.locator(".session-bar")).toContainText("Nova tentativa em");
    await m.step(auto, {
      title: "Reconexão automática",
      text: `Conexões com **Reconectar automaticamente se a conexão cair** tentam sozinhas, esperando cada vez mais entre as tentativas (1, 2, 4, 8, 15 e 30 segundos, no máximo 6 tentativas). A faixa mostra a **contagem regressiva**. Clique em **Agora** para não esperar, ou em **Cancelar** para parar.`,
      shot: "automatica",
      callouts: [
        { target: auto.locator(".session-bar .msg"), label: "Tempo até a próxima tentativa e o número da tentativa." },
        { target: auto.getByRole("button", { name: "Agora" }), label: "Tenta **agora**, sem esperar." },
        { target: auto.getByRole("button", { name: "Cancelar" }), label: "**Cancela** as tentativas automáticas." },
      ],
      notes: [
        { kind: "dica", text: "Ative a opção por conexão no diálogo **Editar**, ou deixe a **pasta** definir para todas as conexões dela." },
        { kind: "atencao", text: "Só **quedas e falhas de rede** (inclusive ao conectar: tempo esgotado ou conexão recusada) são repetidas sozinhas. Se você digitou `exit`, se a senha foi recusada ou se a chave do servidor mudou, o aplicativo **não** tenta de novo." },
      ],
    });
    await auto.clock.resume();

    const fim = await m.open(labSeed());
    await ready(fim);
    await openSession(fim, "hml-app");
    await typeCommand(fim, "exit");
    await expect(fim.locator(".session-bar")).toContainText("Sessão encerrada");
    await m.step(fim, {
      title: "Quando você encerra a sessão",
      text: `Se você digita \`exit\` (ou o servidor encerra a sessão), a faixa mostra **Sessão encerrada** com o código de saída. Isso **não** é uma queda: o aplicativo não reconecta sozinho. Aperte **Enter** ou clique em **Reconectar** para abrir de novo.`,
      shot: "encerrada",
      callouts: [
        { target: fim.locator(".session-bar .msg"), label: "Sessão encerrada, com o código de saída." },
        { target: fim.getByRole("button", { name: "Reconectar" }), label: "Abre uma nova sessão na mesma aba." },
      ],
    });
  },
};
export default chapter;
