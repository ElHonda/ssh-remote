import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "logs-das-sessoes",
  title: "Logs das sessões",
  intro: `O aplicativo **grava cada sessão em um arquivo de log**, por padrão. É útil para consultar depois o que apareceu no terminal (um erro, o resultado de um comando longo) ou para ter um **registro** do que foi feito em um servidor. O log fica **só neste computador**.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await openSession(page, "web-01");
    const rec = page.getByRole("button", { name: "Sessão sendo gravada em log" });
    await expect(rec).toBeVisible();
    await m.step(page, {
      title: "A sessão está sendo gravada",
      text: `Enquanto uma sessão grava, aparece o selo **REC** no canto do terminal. Passe o mouse para ver o **arquivo** onde ela está sendo gravada e clique para **abrir a pasta** dos logs daquela conexão. Cada sessão (e cada reconexão) gera **um arquivo novo**, com data e hora no nome: \`logs/<conexão>/2026-11-13_142530.log\` (no formato **Bruto**, o nome termina em \`.raw.log\`).`,
      shot: "rec",
      crop: page.locator(".pane").first(),
      callouts: [{ target: rec, at: "bl", label: "**REC**: clique para abrir a pasta dos logs." }],
      notes: [{ kind: "atencao", text: "O log guarda o que **aparece no terminal**, inclusive resultados de comandos, e isso pode incluir **dados sensíveis** (o conteúdo de um arquivo de configuração, por exemplo). Senhas digitadas **sem eco** (como a do `sudo`) **não** são gravadas. No Linux e no macOS os arquivos ficam com **acesso restrito ao seu usuário**; no Windows valem as permissões da sua pasta de usuário." }],
    });

    await page.getByRole("button", { name: "Preferências" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    await prefs.getByRole("tab", { name: "Logs das sessões" }).click();
    const section = prefs.locator("section", { hasText: "Logs das sessões" });
    await section.scrollIntoViewIfNeeded();
    await m.step(page, {
      title: "Preferências: ligar, formato, pasta e limpeza",
      text: `Em **Preferências > Logs das sessões** você liga ou desliga a gravação (o **padrão é ligado**), escolhe o **formato** e a **pasta** dos logs, vê **quanto espaço ocupam**, abre a pasta e **apaga todos** os logs (sempre com confirmação). **Legível** grava um texto limpo, sem os códigos de cor e de cursor (e **sem as telas cheias**, como o \`vim\` e o \`less\`); **Bruto** grava os bytes como o terminal recebeu, com os códigos de controle, útil para reproduzir a sessão.`,
      shot: "preferencias",
      crop: section,
      callouts: [
        { target: section.getByRole("radiogroup", { name: "Formato do log" }), at: "tr", label: "**Legível** ou **Bruto**." },
        { target: section.getByRole("button", { name: "Escolher…" }), at: "bl", label: "Troque a **pasta** dos logs." },
      ],
      notes: [{ kind: "dica", text: "Arquivos muito grandes são **divididos** em partes de 50 MB (a gravação continua no próximo arquivo)." }],
    });
    await page.keyboard.press("Escape");

    await treeRow(page, "web-01").hover();
    await treeRow(page, "web-01").getByTitle("Editar").click();
    const dlg = page.locator(".modal").first();
    await dlg.getByRole("tab", { name: "Logs" }).click();
    await m.step(page, {
      title: "Cada conexão pode escolher",
      text: `No formulário da conexão, **Log da sessão** deixa **usar a preferência global**, **gravar** ou **não gravar**, e **Formato do log** troca o formato só para ela. **Limpar logs antigos desta conexão** apaga sozinho, ao abrir o aplicativo e ao conectar, os logs com **mais de 30 dias** e o que passar de **500 MB** no total (os mais antigos primeiro). **Sem essa opção, nada é apagado sozinho.**`,
      shot: "conexao",
      crop: dlg,
      callouts: [
        { target: dlg.getByLabel("Log da sessão"), at: "tr", label: "Gravar, não gravar ou o global." },
        { target: dlg.getByLabel(/Limpar logs antigos/), at: "br", label: "Limpeza automática, só se você ligar." },
      ],
    });
    await dlg.getByRole("button", { name: "Cancelar" }).click();
  },
};
export default chapter;
