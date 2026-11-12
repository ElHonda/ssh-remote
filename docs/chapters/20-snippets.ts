import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready } from "../lib/actions";

const SNIPPETS = [
  { id: "s1", name: "Tempo ligado (uptime)", command: "uptime", run: true },
  { id: "s2", name: "Listar arquivos", command: "ls", run: false },
  { id: "s3", name: "Dois ecos", command: "echo um\necho dois", run: true },
];

const chapter: Chapter = {
  id: "snippets",
  title: "Snippets: comandos salvos",
  intro: `**Snippets** são comandos que você usa sempre (reiniciar um serviço, ver o disco, acompanhar um log). Guarde-os uma vez e envie à sessão ativa com dois toques, sem digitar de novo.`,
  async run(m) {
    const page = await m.open(labSeed({ snippets: SNIPPETS }));
    await ready(page);
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click();

    await page.keyboard.press("Control+Shift+P");
    const palette = page.getByRole("dialog", { name: "Snippets" });
    await expect(palette).toBeVisible();
    await m.step(page, {
      title: "A paleta de snippets",
      text: `Aperte **Ctrl+Shift+P** (ou clique no **raio** no canto do painel). Digite para **filtrar** (por nome ou pelo comando, sem diferenciar maiúsculas nem acentos), use **↑ ↓** para escolher e **Enter** para enviar à **sessão ativa**. **Esc** fecha e devolve o foco ao terminal.`,
      shot: "paleta",
      crop: palette,
      callouts: [
        { target: palette.getByRole("textbox", { name: "Buscar snippet" }), at: "tl", label: "**Filtre** digitando." },
        { target: palette.getByRole("option").first(), at: "tr", label: "Item escolhido: **Enter** envia." },
        { target: palette.getByRole("button", { name: "Novo snippet" }), at: "bl", label: "**Novo snippet**." },
      ],
    });

    await palette.getByRole("button", { name: "Novo snippet" }).click();
    const form = page.getByRole("dialog", { name: "Novo snippet" });
    await form.getByLabel("Nome").fill("Reiniciar o nginx");
    await form.getByLabel("Comando").fill("sudo systemctl restart nginx");
    await m.step(page, {
      title: "Criando e editando snippets",
      text: `Dê um **nome**, escreva o **comando** (pode ter **várias linhas**) e escolha se ele **executa ao enviar**. Com **Executar ao enviar** ligado, o aplicativo aperta **Enter** depois do texto; desligado, o texto só **aparece no prompt** para você revisar e apertar Enter. Use o lápis e a lixeira, ao passar o mouse na linha, para **editar** e **excluir**.`,
      shot: "editar",
      crop: form,
      callouts: [
        { target: form.getByLabel("Comando"), at: "tl", label: "O comando, em uma ou mais linhas." },
        { target: form.getByRole("checkbox", { name: /Executar ao enviar/ }), at: "tl", label: "Liga ou desliga o **Enter** automático." },
      ],
      notes: [{ kind: "atencao", text: "Um snippet de **várias linhas** com **Executar ao enviar** roda **todas** as linhas em sequência. Para revisar antes, desligue a opção." }],
    });
    await form.getByRole("button", { name: "Cancelar" }).click();

    await page.keyboard.type("upt");
    await page.keyboard.press("Enter");
    await expect(page.locator(".xterm-rows").last()).toContainText("load average");
    await m.step(page, {
      title: "Enviado à sessão",
      text: `O snippet é **colado** no terminal (como se você tivesse digitado) e, se estiver configurado para isso, **executado**. A barra de status confirma o que foi feito. Se a **transmissão de digitação** estiver ligada, o snippet vai também para as outras sessões marcadas.`,
      shot: "enviado",
      callouts: [
        { target: page.locator(".xterm").last(), at: "tr", label: "O comando rodou na sessão ativa." },
        { target: page.locator(".status .text"), at: "tr", label: "Confirmação na barra de status." },
      ],
      notes: [{ kind: "dica", text: "Os snippets ficam **no seu computador** (arquivo de dados do aplicativo), valem para **todas** as conexões e não são enviados a lugar nenhum além da sessão que você escolher." }],
    });
  },
};
export default chapter;
