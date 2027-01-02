import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { ready, rowAction, statusBar } from "../lib/actions";

type MockWindow = { __mock: { behavior(id: string, b: Record<string, unknown>): void } };

const chapter: Chapter = {
  id: "seguranca",
  title: "Testes de conexão e segurança",
  intro: `O aplicativo foi pensado para **não enviar nada a um servidor que você não reconhece**. Este capítulo mostra como testar uma conexão sem abrir sessão e o que acontece quando a identidade de um servidor não confere.`,
  async run(m) {
    // O laboratório confia em todos os hosts; aqui o web-02 fica de fora para mostrar o primeiro contato.
    const page = await m.open(labSeed({ trusted: ["10.20.0.11:22", "10.20.0.21:22", "10.30.0.5:22", "203.0.113.10:22"] }));
    await ready(page);

    await rowAction(page, "web-01", "Testar (só autentica)");
    await expect(statusBar(page)).toContainText("web-01: autenticação OK");
    await m.step(page, {
      title: "Testar sem abrir sessão",
      text: `A ação **Testar** (botão direito na conexão, **Testar (só autentica)**) conecta, autentica e **desconecta**. Ele **nunca abre um terminal nem executa comandos** no servidor. Serve para conferir se o endereço, o usuário e a senha estão certos.`,
      shot: "teste-ok",
      crop: page.locator(".status"),
      callouts: [{ target: page.locator(".status .text"), at: "tr", label: "Resultado: **autenticação OK**." }],
    });

    await page.evaluate(() => (window as unknown as MockWindow).__mock.behavior("db-01", { authFail: true }));
    await rowAction(page, "db-01", "Testar (só autentica)");
    await expect(statusBar(page)).toContainText("db-01: autenticação recusada");
    await m.step(page, {
      title: "Quando a senha é recusada",
      text: `Se o servidor recusar as credenciais, o resultado aparece em vermelho. Abra **Editar** na conexão e confira o usuário e a senha. O aplicativo **não repete** a tentativa sozinho, para não bloquear a sua conta por excesso de erros.`,
      shot: "teste-recusado",
      crop: page.locator(".status"),
      callouts: [{ target: page.locator(".status .text"), at: "tr", label: "Autenticação recusada." }],
    });

    await page.evaluate(() => (window as unknown as MockWindow).__mock.behavior("web-02", { unknownHost: true }));
    await rowAction(page, "web-02", "Testar (só autentica)");
    const trust = page.getByRole("alertdialog");
    await expect(trust.getByRole("heading", { name: "Host desconhecido" })).toBeVisible();
    await m.step(page, {
      title: "Confiando num servidor novo",
      shot: "host-novo",
      crop: trust,
      callouts: [
        { target: trust.locator(".confirm-detail code"), at: "tr", label: "A **impressão digital** (*fingerprint*) da chave do servidor. Compare com a que o administrador informou." },
        { target: trust.getByRole("button", { name: "Confiar e continuar" }), at: "tl", label: "Só confie se a impressão digital conferir." },
      ],
      text: `Na **primeira vez** que você conecta a um servidor, o aplicativo mostra a **impressão digital** (*fingerprint*) da chave dele e pergunta se você confia. Compare com a que o administrador do servidor informou e clique em **Confiar e continuar** só se forem iguais (na dúvida, **Cancelar**). A partir daí, o aplicativo memoriza e confere a cada conexão.

Se a chave de um servidor **mudar** depois, a conexão é **interrompida antes de enviar qualquer senha** e uma mensagem de **ALERTA** explica o que aconteceu.`,
      notes: [
        { kind: "atencao", text: "Um alerta de chave alterada pode indicar que alguém está se passando pelo servidor. **Não insista**: confirme com o administrador se o servidor foi reinstalado antes de continuar." },
        { kind: "dica", text: "Em conexões com jump host, a identidade de **cada salto** é conferida separadamente." },
      ],
    });
    await trust.getByRole("button", { name: "Confiar e continuar" }).click();
    await expect(statusBar(page)).toContainText("web-02: autenticação OK");

    await m.step(page, {
      title: "Onde ficam os seus dados",
      text: `Tudo fica **no seu computador**, na pasta de configuração do aplicativo:

- **Linux:** \`~/.config/ssh-remote/\`
- **macOS:** \`~/Library/Application Support/ssh-remote/\`
- **Windows:** \`%APPDATA%\\ssh-remote\\\`

| Arquivo | O que guarda |
|---|---|
| \`connections.json\` | a árvore de pastas e conexões (**sem senhas**) |
| \`vault.json\` | as senhas, **criptografadas** pela senha mestra |
| \`known_hosts.json\` | os servidores em que você já confiou |
| \`workspace.json\` | as abas abertas da última sessão |
| \`settings.json\` | as suas preferências |
| \`snippets.json\` e \`history.json\` | os snippets e os comandos que o assistente lembrou |
| \`sync.json\` | a configuração da sincronização |
| \`logs/\` e \`themes/\` | os logs das sessões e os temas importados |

Para fazer **backup**, copie essa pasta. A senha mestra que você pediu para **lembrar** fica no cofre do sistema, fora dela. Para recomeçar do zero, feche o aplicativo e apague-a.`,
    });
  },
};
export default chapter;
