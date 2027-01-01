import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { openSession, ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "script-de-inicializacao",
  title: "Script de inicialização do terminal",
  intro: `Sempre começa a sessão do mesmo jeito? Entrar numa pasta, ativar um ambiente, exportar uma variável? O **script de inicialização** faz isso por você: são linhas de comando que o aplicativo **digita na sessão** assim que o terminal inicia. Ele roda **também a cada reconexão**, porque a sessão nova é um terminal novo.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await treeRow(page, "web-01").hover();
    await treeRow(page, "web-01").getByTitle("Editar").click();
    const dlg = page.locator(".modal").first();
    await dlg.getByRole("tab", { name: "Terminal" }).click();
    const script = dlg.getByLabel("Script de inicialização", { exact: true });
    await dlg.locator(".fld", { hasText: "Script de inicialização" }).getByLabel("Herdar da pasta").uncheck().catch(() => undefined);
    await script.fill("cd /var/log\nexport AMBIENTE=producao\necho pronto");
    await script.scrollIntoViewIfNeeded();
    await m.step(page, {
      title: "Escrevendo o script na conexão",
      text: `No formulário da conexão, o campo **Script de inicialização** aceita **uma linha por comando**. Linhas em branco são ignoradas. Cada linha é digitada **na ordem** e o aplicativo **espera o prompt voltar** antes de mandar a próxima, então um comando demorado não é atropelado.`,
      shot: "campo",
      crop: dlg,
      callouts: [{ target: script, at: "tl", label: "Uma linha por comando, na ordem em que devem rodar." }],
      notes: [{ kind: "atencao", text: "**Não coloque senhas** no script: ele fica salvo em texto no arquivo de conexões. Para senhas, use o cofre." }, { kind: "dica", text: "Já tem o script pronto num arquivo? Use **Carregar de um arquivo .sh…** (na conexão ou na pasta): o texto entra no campo para você **revisar** antes de salvar. A linha `#!/bin/bash` do começo é descartada, e o arquivo vira uma **cópia**: editar o arquivo depois não muda a conexão. O aplicativo só lê o arquivo, nunca o executa aqui." }],
    });
    await dlg.getByRole("button", { name: "Salvar" }).click();

    await openSession(page, "web-01");
    await expect.poll(async () => (await page.locator(".xterm-rows").last().textContent()) ?? "", { timeout: 15000 }).toContain("pronto");
    // O aviso «linha X de N» some quando o script termina; fotografar antes ou depois dele mudava a imagem a cada geração.
    await expect(page.locator(".script-badge")).toHaveCount(0);
    await m.step(page, {
      title: "O que acontece ao conectar",
      text: `Ao conectar, o aplicativo espera o **primeiro prompt** e digita as linhas como se fossem suas (você as vê na tela). Enquanto roda, aparece o aviso **Script de inicialização: linha X de N**, com o botão **Pular** para interromper o que falta. Se o terminal não voltar ao prompt a tempo, o script **para** e avisa. O script aceita até **100 linhas** e **8000 caracteres**.`,
      shot: "rodando",
      crop: page.locator(".pane").first(),
      callouts: [{ target: page.locator(".xterm").last(), at: "tr", label: "As linhas do script, digitadas na sessão." }],
      notes: [{ kind: "dica", text: "O que o script digita **não entra no histórico** do assistente de comandos e **não vai para a transmissão** de digitação. A saída aparece normalmente no **log** da sessão." }],
    });

    await treeRow(page, "Produção").hover();
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar", exact: true }).click();
    const pasta = page.locator(".modal").first();
    await pasta.getByRole("checkbox", { name: "Script de inicialização" }).check();
    await pasta.getByLabel("Script de inicialização padrão").fill("cd /srv\nls");
    await pasta.getByLabel("Script de inicialização padrão").scrollIntoViewIfNeeded();
    await m.step(page, {
      title: "Um script para a pasta inteira",
      text: `Uma **pasta** também pode definir o script (em **Padrões da pasta**). As conexões de dentro que marcarem **Herdar da pasta** no campo do script usam o da pasta mais próxima; com a herança ligada, o campo da conexão fica **desabilitado** e mostra o texto herdado. Desmarque **Herdar da pasta** para escrever um script só da conexão.`,
      shot: "pasta",
      crop: pasta,
      callouts: [{ target: pasta.getByLabel("Script de inicialização padrão"), at: "tl", label: "O script que as conexões da pasta herdam." }],
      notes: [
        { kind: "atencao", text: "**Importar** um arquivo (do mRemoteNG, do `~/.ssh/config` ou um JSON exportado) **nunca traz scripts**: eles são descartados e o relatório avisa. Assim, um arquivo de terceiros não consegue fazer o aplicativo digitar comandos nos seus servidores. A **exportação** mantém os scripts, mas ao importar de volta é preciso reescrevê-los." },
        { kind: "dica", text: "O **Testar** da conexão **nunca roda o script**: ele só autentica e desconecta." },
      ],
    });
    await pasta.getByRole("button", { name: "Cancelar" }).click();
  },
};
export default chapter;
