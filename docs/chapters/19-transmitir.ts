import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "transmitir",
  title: "Digitar em várias sessões ao mesmo tempo",
  intro: `Para rodar o mesmo comando em vários servidores (atualizar pacotes, conferir um serviço, reiniciar um processo), use a **transmissão de digitação**: o que você digita (ou cola) numa sessão vai também para as outras que você marcou.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);

    await treeRow(page, "Produção").hover();
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Abrir todas", exact: true }).click();
    for (const n of ["web-01", "web-02", "db-01"]) {
      await expect(page.locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: n }) }).locator(".xterm-rows")).toContainText(":~$");
    }
    await page.locator(".xterm").first().click();
    await page.keyboard.press("Control+Shift+B");
    const dlg = page.getByRole("dialog", { name: "Transmitir digitação" });
    await expect(dlg).toBeVisible();
    await dlg.getByRole("checkbox", { name: "db-01" }).uncheck();
    await m.step(page, {
      title: "Escolhendo as sessões",
      text: `Aperte **Ctrl+Shift+B** (ou clique no ícone de **antena** no canto do painel). A janela lista as **sessões abertas** (as que não estão conectadas aparecem desabilitadas): marque as que vão receber a digitação, ou use **Marcar todas** e **Limpar**. É preciso **pelo menos duas**. O aviso está ali por um motivo: tudo o que você digitar vai para **todas** as marcadas, **inclusive senhas e comandos destrutivos**.`,
      shot: "escolher",
      crop: dlg,
      callouts: [
        { target: dlg.getByRole("checkbox", { name: "web-01" }), at: "tl", label: "Sessões **marcadas** participam. A cor da conexão ajuda a não misturar ambientes." },
        { target: dlg.getByRole("button", { name: /^Iniciar transmissão/ }), at: "tl", label: "Começa a transmitir (aqui, para 2 sessões)." },
      ],
      notes: [{ kind: "atencao", text: "Antes de começar, **confira os servidores** marcados. Use as **cores** das conexões (produção em vermelho, por exemplo) para não transmitir para o ambiente errado." }],
    });
    await dlg.getByRole("button", { name: /^Iniciar transmissão/ }).click();

    const pane = (n: string) => page.locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: n }) });
    await pane("web-01").locator(".xterm").click();
    await page.keyboard.type("whoami", { delay: 10 });
    await page.keyboard.press("Enter");
    await expect(pane("web-02").locator(".xterm-rows")).toContainText("deploy");
    await m.step(page, {
      title: "Transmitindo",
      text: `Com a transmissão ligada, uma **faixa vermelha** avisa no topo e as abas participantes ganham o ícone de antena. O que você digita numa sessão marcada aparece **nas duas** (aqui, \`whoami\` rodou em web-01 e web-02). A sessão **db-01**, que ficou de fora, **não é tocada**, mesmo se você digitar nela.`,
      shot: "transmitindo",
      callouts: [
        { target: page.locator(".broadcast-banner"), at: "bl", label: "**Faixa de aviso** enquanto a transmissão está ligada." },
        { target: page.locator(".dv-tab", { hasText: "web-02" }).first(), at: "bl", label: "Aba **em transmissão** (ícone de antena)." },
        { target: page.locator(".dv-tab", { hasText: "db-01" }).first(), at: "bl", label: "Fora da transmissão: não recebe nada." },
      ],
      notes: [
        { kind: "dica", text: "**Colar** também é transmitido. Clique em **Parar** na faixa para encerrar; fechar sessões até restar **uma só** também encerra a transmissão." },
        { kind: "atencao", text: "Só sessões **conectadas** recebem. Uma sessão que caiu fica de fora sem tentar reconectar sozinha, para um Enter transmitido não reabrir conexões por acidente." },
      ],
    });
  },
};
export default chapter;
