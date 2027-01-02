import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { VAULT_PASSWORD } from "../lib/seeds";
import { modal } from "../lib/actions";

const chapter: Chapter = {
  id: "cofre",
  title: "Cofre de senhas",
  intro: `As senhas das conexões ficam num **cofre criptografado**, protegido por uma **senha mestra** que só você conhece. Nenhuma senha é gravada em texto claro. O cofre é criado na primeira vez que você abre o aplicativo.`,
  async run(m) {
    const page = await m.open({ vaultExists: false });

    await m.step(page, {
      title: "Criando o cofre",
      text: `Na primeira abertura, o aplicativo pede para você **escolher a senha mestra**. Digite-a duas vezes e clique em **Criar cofre**.`,
      shot: "criar-cofre",
      crop: modal(page),
      callouts: [
        { target: page.getByPlaceholder("Senha", { exact: true }), label: "A **senha mestra** que protege todas as outras." },
        { target: page.getByPlaceholder("Repita a senha"), label: "Repita para evitar erro de digitação." },
        { target: page.getByRole("button", { name: "Agora não" }), label: "**Agora não**: usa o aplicativo sem cofre (só funcionam as conexões que não precisam de senha salva: por chave, agente, autenticação interativa ou WSL)." },
      ],
      notes: [{ kind: "atencao", text: "A senha mestra **não pode ser recuperada**. Se você a esquecer, será preciso apagar o cofre (o arquivo `vault.json`, veja *Testes de conexão e segurança*) e cadastrar as senhas de novo." }],
    });

    await page.getByPlaceholder("Senha", { exact: true }).fill(VAULT_PASSWORD);
    await page.getByPlaceholder("Repita a senha").fill("outra-coisa");
    await m.step(page, {
      title: "Conferindo a senha",
      text: `Se as duas senhas forem diferentes, o aplicativo avisa e não deixa criar o cofre.`,
      shot: "senhas-diferentes",
      crop: modal(page),
      callouts: [{ target: page.getByText("As senhas não coincidem"), label: "Aviso: as senhas não coincidem." }],
    });

    await page.getByPlaceholder("Repita a senha").fill(VAULT_PASSWORD);
    await page.getByRole("button", { name: "Criar cofre" }).click();
    await expect(page.locator(".vault")).toContainText("Aberto");
    await m.step(page, {
      title: "Cofre aberto",
      text: `Com o cofre criado, o indicador no topo muda para **Aberto** (em verde). Enquanto ele estiver aberto, as senhas salvas são usadas automaticamente.`,
      shot: "cofre-aberto",
      crop: page.locator(".brand"),
      callouts: [{ target: page.locator(".vault"), label: "Indicador do cofre: **Aberto**." }],
    });

    // Próxima abertura do aplicativo: o cofre existe e está bloqueado.
    await page.reload();
    await page.waitForSelector(".sidebar");
    await expect(page.getByRole("heading", { name: "Desbloquear cofre" })).toBeVisible();
    await m.step(page, {
      title: "Desbloqueando nas próximas vezes",
      text: `A cada vez que você abre o aplicativo, ele pede a senha mestra para **desbloquear** o cofre. Se preferir não digitá-la sempre, marque **Lembrar neste computador** (veja o próximo passo).`,
      shot: "desbloquear",
      crop: modal(page),
      callouts: [
        { target: page.getByRole("button", { name: "Desbloquear" }), label: "Confirma a senha mestra." },
        { target: page.getByLabel("Lembrar neste computador (cofre do sistema)"), at: "tl", label: "**Lembrar neste computador**: guarda a senha mestra no cofre do sistema." },
      ],
    });

    await page.getByPlaceholder("Senha", { exact: true }).fill("senha-errada");
    await page.getByRole("button", { name: "Desbloquear" }).click();
    await expect(page.getByText("senha mestra incorreta")).toBeVisible();
    await m.step(page, {
      title: "Senha incorreta",
      text: `Com a senha errada, o cofre continua bloqueado e o aplicativo mostra o motivo. Você pode tentar de novo.`,
      shot: "senha-incorreta",
      crop: modal(page),
      callouts: [{ target: page.getByText("senha mestra incorreta"), label: "Mensagem de erro." }],
    });

    await page.getByRole("button", { name: "Agora não" }).click();
    await expect(page.locator(".vault")).toContainText("Bloqueado");
    await m.step(page, {
      title: "Cofre bloqueado",
      text: `Se você escolher **Agora não**, o aplicativo abre com o cofre **Bloqueado**. Conexões que usam senha não abrem até você desbloqueá-lo: clique no indicador para tentar de novo, ou abra uma conexão e o aplicativo pede a senha mestra.`,
      shot: "cofre-bloqueado",
      crop: page.locator(".brand"),
      callouts: [{ target: page.locator(".vault"), label: "Indicador do cofre: **Bloqueado** (clique para desbloquear)." }],
    });

    // Lembrar a senha mestra no cofre do sistema (o indicador "Bloqueado" reabre o diálogo).
    await page.locator(".vault").click();
    await page.getByPlaceholder("Senha", { exact: true }).fill(VAULT_PASSWORD);
    await page.getByLabel("Lembrar neste computador (cofre do sistema)").check();
    await page.getByRole("button", { name: "Desbloquear" }).click();
    await expect(page.locator(".vault")).toContainText("Aberto");
    await page.reload();
    await page.waitForSelector(".sidebar");
    await expect(page.locator(".vault")).toContainText("Aberto");
    await expect(page.getByRole("heading", { name: "Desbloquear cofre" })).toHaveCount(0);
    await m.step(page, {
      title: "Abrindo sozinho com a senha lembrada",
      text: `Com **Lembrar neste computador** marcado, a senha mestra fica guardada no **cofre do sistema** (Credential Manager no Windows, Keychain no macOS, Secret Service no Linux), protegida pela sua conta. Na próxima abertura o cofre **abre sozinho**, sem pedir nada. As **senhas das conexões** continuam no arquivo criptografado do aplicativo; o sistema guarda só a chave que o abre.`,
      shot: "lembrada",
      crop: page.locator(".sidebar .brand"),
      callouts: [{ target: page.locator(".vault"), at: "bl", label: "O cofre já abriu **sozinho** ao iniciar." }],
      notes: [
        { kind: "atencao", text: "Quem usa o seu computador **já logado na sua conta** consegue abrir o cofre. Use esta opção só em máquinas que são suas." },
        { kind: "dica", text: "Para voltar a digitar a senha, abra **Preferências** > **Segurança** e clique em **Esquecer a senha guardada**. Se o sistema não tiver cofre disponível, o aplicativo avisa e continua pedindo a senha normalmente." },
      ],
    });
  },
};
export default chapter;
