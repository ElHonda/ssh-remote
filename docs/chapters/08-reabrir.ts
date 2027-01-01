import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready, statusBar } from "../lib/actions";

type MockWindow = { __mock: { disk(): { workspace: { panels?: Record<string, unknown> } | null } } };

const chapter: Chapter = {
  id: "reabrir",
  title: "Reabrindo a última sessão",
  intro: `O aplicativo **lembra quais terminais estavam abertos** e como estavam organizados. Na próxima vez que você o abrir, basta um clique para voltar ao ponto onde parou, mesmo depois de um fechamento inesperado.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await openSession(page, "web-01");
    await openSession(page, "db-01");
    // O layout é salvo sozinho, pouco depois de cada mudança.
    await expect.poll(() => page.evaluate(() => Object.keys((window as unknown as MockWindow).__mock.disk().workspace?.panels ?? {}).length)).toBe(2);

    await page.reload();
    await page.waitForSelector(".sidebar");
    await ready(page);
    await expect(page.locator(".restore-banner")).toBeVisible();
    await m.step(page, {
      title: "A faixa de reabertura",
      text: `Ao abrir o aplicativo (e desbloquear o cofre), uma faixa azul informa **quantos terminais estavam abertos** da última vez. Nada é reaberto sozinho: a escolha é sua. As abas que estavam em **janela separada** (recurso experimental) **não são guardadas**, então não voltam.`,
      shot: "faixa",
      crop: [page.locator(".restore-banner"), page.locator(".empty")],
      callouts: [
        { target: page.getByRole("button", { name: "Reabrir" }), label: "**Reabrir**: volta às mesmas abas e painéis e reconecta cada sessão." },
        { target: page.getByRole("button", { name: "Descartar" }), label: "**Descartar**: começa do zero e esquece a disposição anterior." },
      ],
      notes: [{ kind: "dica", text: "Se você abrir uma conexão sem escolher, a disposição antiga continua guardada até você decidir." }],
    });

    await page.getByRole("button", { name: "Reabrir" }).click();
    await expect(page.locator(".dv-tab")).toHaveCount(2);
    await expect(statusBar(page)).toContainText("Reabertas 2 sessões");
    await m.step(page, {
      title: "Sessões reabertas",
      text: `As abas voltam para o mesmo lugar e cada sessão **reconecta**. A barra de estado mostra quantas foram reabertas. Se uma conexão tiver sido **excluída** nesse meio-tempo, ela é omitida e o aviso informa quantas.`,
      shot: "reaberto",
      callouts: [
        { target: page.locator(".dv-tab", { hasText: "web-01" }).first(), label: "As abas voltam como estavam." },
        { target: page.locator(".dv-tab", { hasText: "db-01" }).first(), label: "Cada sessão é reconectada." },
      ],
    });
  },
};
export default chapter;
