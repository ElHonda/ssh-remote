import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed, conn, LAB_ROOTS } from "../lib/seeds";
import { ready, rowAction, statusBar, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "autenticacao-interativa",
  title: "Servidores com código de verificação (2FA)",
  intro: `Alguns servidores não aceitam só a senha: depois dela pedem um **código de verificação** (aplicativo autenticador, token, SMS). É a autenticação **interativa** (*keyboard-interactive*, usada por PAM, Duo, Google Authenticator e outros). O aplicativo mostra as perguntas do servidor e envia as suas respostas.`,
  async run(m) {
    const seed = labSeed({
      roots: [
        ...LAB_ROOTS,
        conn({ id: "vpn-2fa", name: "vpn-2fa", host: "203.0.113.20", user: "admin", interactive: true, secret_ref: "vpn-2fa" }),
        conn({ id: "intranet-2fa", name: "intranet-2fa", host: "203.0.113.21", user: "admin", interactive: true }),
      ],
      secrets: { prod: "x", "db-01": "x", "hml-app": "x", bastiao: "x", "vpn-2fa": "senha-do-servidor" },
    });
    const page = await m.open(seed);
    await ready(page);

    await rowAction(page, "bastiao", "Editar");
    const dlg = page.locator(".modal").first();
    await dlg.getByRole("tab", { name: "Acesso" }).click();
    await dlg.getByRole("button", { name: "Interativa" }).click();
    await expect(dlg).toContainText("O servidor pergunta");
    await m.step(page, {
      title: "Escolhendo a autenticação interativa",
      text: `No diálogo da conexão, escolha **Interativa** em **Autenticação**. A senha é **opcional**: se você a guardar, o aplicativo a usa sozinho quando o servidor pedir a senha, e só pergunta o que sobrar (o código). Sem senha guardada, ele pergunta tudo a cada conexão.`,
      shot: "escolher",
      crop: dlg,
      callouts: [
        { target: dlg.locator(".seg"), at: "tl", label: "Forma de autenticação: **Interativa**." },
        { target: dlg.getByLabel("Senha (opcional)"), at: "tl", label: "**Senha opcional**, guardada no cofre." },
      ],
      notes: [{ kind: "dica", text: "Também dá para definir **Interativa** como padrão de uma **pasta** (campo **Autenticação** em **Padrões da pasta**) e deixar as conexões herdarem." }],
    });
    await dlg.getByRole("button", { name: "Cancelar" }).click();

    // Sem senha guardada: o servidor pergunta a senha e depois o código.
    await treeRow(page, "intranet-2fa").dblclick();
    const first = page.getByRole("dialog", { name: "Autenticação adicional" });
    await expect(first).toBeVisible();
    await first.getByLabel("Password").fill("senha-do-servidor");
    await m.step(page, {
      title: "O servidor pergunta",
      text: `Ao abrir a conexão, uma janela mostra **o que o servidor pediu**: de qual servidor vem a pergunta, para qual usuário, e os campos. Campos de **senha** ficam ocultos; **códigos** de uso único aparecem enquanto você digita. Clique em **Enviar** (ou aperte **Enter**). **Cancelar** (ou **Esc**) interrompe a conexão.`,
      shot: "senha",
      crop: first,
      callouts: [
        { target: first.getByLabel("Password"), at: "tl", label: "A pergunta do servidor (aqui, a senha), com o texto dele." },
        { target: first.getByRole("button", { name: "Enviar" }), at: "tl", label: "Envia a resposta ao servidor." },
      ],
    });
    await first.getByRole("button", { name: "Enviar" }).click();
    const second = page.getByRole("dialog", { name: "Verificação em duas etapas" });
    await expect(second).toBeVisible();
    await second.getByLabel("Verification code").fill("123456");
    await m.step(page, {
      title: "O código de verificação",
      text: `Em seguida o servidor pede o **código**, geralmente com uma instrução (aqui, “abra o aplicativo autenticador”). Digite o código atual e envie. Se o código estiver errado, a conexão falha com **autenticação recusada** e **Tentar de novo** faz o servidor perguntar outra vez. Alguns servidores repetem a pergunta na própria tentativa; o aplicativo responde até **8 rodadas** antes de desistir.`,
      shot: "codigo",
      crop: second,
      callouts: [
        { target: second.getByLabel("Verification code"), at: "tl", label: "Código de uso único (visível ao digitar)." },
        { target: second.locator(".ki-instructions"), at: "tl", label: "Instrução enviada pelo próprio servidor." },
      ],
    });
    await second.getByRole("button", { name: "Enviar" }).click();
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$");

    // Com a senha guardada: só o código.
    await rowAction(page, "vpn-2fa", "Testar (só autentica)");
    const only = page.getByRole("dialog", { name: "Verificação em duas etapas" });
    await expect(only).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Autenticação adicional" })).toHaveCount(0);
    await only.getByLabel("Verification code").fill("123456");
    await only.getByRole("button", { name: "Enviar" }).click();
    await expect(statusBar(page)).toContainText("vpn-2fa: autenticação OK");
    await m.step(page, {
      title: "Com a senha guardada, só o código",
      text: `A conexão **vpn-2fa** tem a senha no cofre: o aplicativo a enviou sozinho e perguntou **apenas o código**. A ação **Testar** (botão direito na conexão) também funciona com 2FA: confere que você consegue autenticar, **sem abrir terminal nem executar comandos**.`,
      shot: "so-codigo",
      crop: page.locator(".status"),
      callouts: [{ target: page.locator(".status .text"), at: "tr", label: "Resultado do teste, depois de informar só o código." }],
      notes: [
        { kind: "atencao", text: "A senha guardada é enviada **uma única vez**. Se o servidor voltar a pedi-la (porque estava errada), a pergunta aparece para você, em vez de repetir a mesma senha." },
        { kind: "dica", text: "Só **pedidos de senha** são respondidos sozinhos. Códigos, tokens e trocas de senha **sempre** são perguntados a você." },
      ],
    });
  },
};
export default chapter;
