import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { modal, ready, rowAction, statusBar, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "heranca",
  title: "Pastas que passam valores adiante",
  intro: `Quando muitas conexões compartilham o mesmo usuário, a mesma senha ou a mesma porta, não precisa repetir tudo em cada uma. Defina **uma vez na pasta** e as conexões de dentro **herdam**. Se algum dia o valor mudar, você corrige num lugar só.`,
  async run(m) {
    const page = await m.open(labSeed(), { width: 1280, height: 1000 });
    await ready(page);

    await rowAction(page, "Produção", "Editar");
    const dlg = modal(page);
    await expect(dlg.getByRole("heading", { name: "Editar pasta" })).toBeVisible();
    await m.step(page, {
      title: "Definindo os padrões de uma pasta",
      text: `Edite a pasta e use a seção **Padrões da pasta**. Marque o que a pasta deve definir: **usuário**, **porta**, **autenticação**, **jump host**, **reconexão automática**, **esquema de cores do terminal**, **prefixo e sufixo do host** e **script de inicialização**. O que ficar desmarcado não é definido pela pasta.`,
      shot: "padroes-da-pasta",
      crop: dlg,
      callouts: [
        { target: dlg.locator(".defrow", { hasText: "Usuário" }), label: "Usuário padrão: **deploy**." },
        { target: dlg.locator(".defrow", { hasText: "Autenticação" }), label: "Autenticação padrão: **senha**. A senha fica no cofre, não no arquivo de configuração." },
        { target: dlg.locator(".defrow", { hasText: "Reconexão" }), label: "Reconexão automática ligada para as conexões da pasta." },
      ],
    });
    await dlg.getByRole("button", { name: "Cancelar" }).click();

    await rowAction(page, "web-01", "Editar");
    await expect(dlg.getByRole("heading", { name: "Editar conexão" })).toBeVisible();
    await dlg.getByRole("tab", { name: "Acesso" }).click();
    await expect(dlg.locator(".fld", { hasText: "Usuário" }).locator("input:not([type=checkbox])")).toHaveValue("deploy"); // o valor da pasta, desabilitado
    await expect(dlg.locator(".fld", { hasText: "Usuário" }).locator("input:not([type=checkbox])")).toBeDisabled();
    await m.step(page, {
      title: "Herdando na conexão",
      text: `Na conexão, cada campo tem **Herdar da pasta**. Quando marcado, o mesmo campo fica **desabilitado** e mostra o **valor da pasta** (a senha nunca é exibida); passe o mouse sobre o campo para ver **de qual pasta** vem. Aqui, **web-01** não tem usuário nem senha próprios: usa os da pasta *Produção*.`,
      shot: "heranca-na-conexao",
      crop: dlg,
      callouts: [
        { target: dlg.locator(".fld", { hasText: "Usuário" }).locator(".inh"), label: "**Herdar da pasta** marcado para o usuário." },
        { target: dlg.locator(".fld", { hasText: "Usuário" }).locator("input:not([type=checkbox])"), at: "bl", label: "O valor da pasta (**deploy**), desabilitado." },
        { target: dlg.getByLabel("Senha herdada da pasta"), at: "bl", label: "A senha também vem da pasta (não é mostrada)." },
      ],
      notes: [{ kind: "dica", text: "Cada campo herda **separadamente**: dá para herdar a senha da pasta e ter uma porta própria, por exemplo." }],
    });
    await dlg.getByRole("button", { name: "Cancelar" }).click();

    // Prefixo e sufixo do host definidos na pasta.
    await treeRow(page, "Produção").hover();
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar", exact: true }).click();
    const pasta = page.locator(".modal").first();
    await pasta.getByRole("checkbox", { name: "Prefixo do host" }).check();
    await pasta.getByLabel("Prefixo do host", { exact: true }).last().fill("10.20.0.");
    await pasta.getByRole("checkbox", { name: "Sufixo do host" }).check();
    await pasta.getByLabel("Sufixo do host", { exact: true }).last().fill(".corp");
    await pasta.getByLabel("Prefixo do host", { exact: true }).last().scrollIntoViewIfNeeded();
    await m.step(page, {
      title: "Prefixo e sufixo do host na pasta",
      text: `Quando muitos servidores de uma pasta compartilham o começo (ou o fim) do endereço, defina o **prefixo** e/ou o **sufixo do host** na pasta, por exemplo \`10.20.0.\` e \`.corp\`. As conexões da pasta guardam só a **parte que muda**: com o prefixo \`10.20.0.\`, a conexão \`21\` conecta em \`10.20.0.21\`.`,
      shot: "prefixo",
      crop: pasta,
      callouts: [
        { target: pasta.getByLabel("Prefixo do host", { exact: true }).last(), at: "tl", label: "**Prefixo**: o começo do endereço." },
        { target: pasta.getByLabel("Sufixo do host", { exact: true }).last(), at: "bl", label: "**Sufixo**: o fim do endereço." },
      ],
      notes: [{ kind: "dica", text: "Pastas de dentro podem definir o seu: vale o prefixo (e o sufixo) da pasta **mais próxima** que o define." }],
    });
    await pasta.getByRole("button", { name: "Salvar" }).click();

    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Nova conexão aqui" }).click();
    const nova = page.locator(".modal").first();
    await nova.getByLabel("Nome").fill("app-21");
    await nova.getByLabel("Host", { exact: true }).fill("21");
    await expect(nova.getByTestId("host-full")).toHaveText("10.20.0.21.corp");
    await m.step(page, {
      title: "A conexão completa o host pela pasta",
      text: `Numa conexão nova **dentro dessa pasta**, a opção **Completar o host com o prefixo/sufixo da pasta** já vem marcada: o campo **Host** mostra o prefixo e o sufixo ao redor e você digita só o meio. Abaixo, o aplicativo mostra o endereço completo em que vai **conectar**. Desmarque a opção para digitar um endereço inteiro, de outra rede.`,
      shot: "host-completo",
      crop: nova,
      callouts: [
        { target: nova.locator(".host-group"), at: "tl", label: "Só o meio é digitado; o resto vem da pasta." },
        { target: nova.getByLabel("Completar o host com o prefixo/sufixo da pasta"), at: "bl", label: "Desmarque para usar um endereço completo." },
      ],
      notes: [{ kind: "atencao", text: "Conexões que já existiam **não mudam sozinhas**: marque a opção na conexão e deixe no campo Host só a parte final." }],
    });
    await nova.getByRole("button", { name: "Cancelar" }).click();

    await rowAction(page, "web-01", "Testar (só autentica)");
    await expect(statusBar(page)).toContainText("web-01: autenticação OK");
    await m.step(page, {
      title: "Conferindo com o Testar",
      text: `A ação **Testar** (botão direito na conexão) usa exatamente os valores efetivos (os herdados incluídos) e só confere se a **autenticação** funciona, sem executar nenhum comando no servidor.`,
      shot: "teste-ok",
      crop: page.locator(".status"),
      callouts: [{ target: page.locator(".status .text"), at: "tr", label: "Resultado do teste: **autenticação OK**." }],
    });

    await m.step(page, {
      title: "Qual valor vale?",
      text: `Para cada campo marcado como herdado, vale o valor da **pasta mais próxima** que o define, subindo a partir da pasta onde a conexão está:

1. Se a pasta da conexão define o campo, vale esse valor.
2. Se não define, o aplicativo olha a pasta de cima, e assim por diante.
3. Se **nenhuma** pasta define, vale o valor da própria conexão.

Ao **mover** uma conexão para outra pasta, ela passa a herdar os valores da pasta nova.`,
      notes: [
        { kind: "atencao", text: "Se você marca **Herdar da pasta** mas nenhuma pasta define aquele campo, o aplicativo avisa que vale o valor da conexão. O usuário, por exemplo, volta a ser obrigatório." },
        { kind: "dica", text: "Um **jump host** herdado nunca aponta para a própria conexão: o bastião dentro da pasta conecta direto, sem passar por si mesmo." },
      ],
    });
  },
};
export default chapter;
