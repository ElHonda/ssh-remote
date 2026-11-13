import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { modal, ready, rowAction, statusBar } from "../lib/actions";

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
      text: `Edite a pasta e use a seção **Padrões da pasta**. Marque o que a pasta deve definir: **usuário**, **porta**, **autenticação**, **jump host** e **reconexão automática**. O que ficar desmarcado não é definido pela pasta.`,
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

    await rowAction(page, "web-01", "Testar (só autentica)");
    await expect(statusBar(page)).toContainText("web-01: autenticação OK");
    await m.step(page, {
      title: "Conferindo com o botão Testar",
      text: `O botão **Testar** usa exatamente os valores efetivos (os herdados incluídos) e só confere se a **autenticação** funciona, sem executar nenhum comando no servidor.`,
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
