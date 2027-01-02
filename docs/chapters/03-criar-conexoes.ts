import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { field, labeled, modal, ready, statusBar, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "criar-conexoes",
  title: "Criando conexões",
  intro: `Uma **conexão** guarda tudo o que é preciso para entrar num servidor: endereço, usuário e forma de autenticação. Depois de cadastrada, abrir a sessão é um clique.`,
  async run(m) {
    const page = await m.open(labSeed(), { width: 1280, height: 900 });
    await ready(page);

    await page.getByTitle("Nova conexão").click();
    const dlg = modal(page);
    await expect(dlg.getByRole("heading", { name: "Nova conexão" })).toBeVisible();
    await m.step(page, {
      title: "O diálogo de nova conexão",
      text: `Clique em **＋** na barra lateral (ou em **Criar conexão**, quando a lista está vazia). O formulário tem **abas** na lateral: **Geral** (nome, pasta, host, descrição e cor), **Acesso** (usuário, porta, autenticação e jump host), **Terminal** (mouse, reconexão e script de inicialização), **Túneis** (redirecionamento de portas) e **Logs**. Os campos obrigatórios são **Nome**, **Host** e **Usuário**.`,
      shot: "dialogo",
      crop: dlg,
      callouts: [
        { target: labeled(dlg, "Nome"), label: "**Nome** que aparece na árvore." },
        { target: labeled(dlg, "Host"), label: "**Host**: nome ou endereço IP do servidor." },
        { target: dlg.getByRole("tablist"), at: "tr", label: "As **abas**: a de **Acesso** tem usuário, porta e autenticação." },
        { target: dlg.getByLabel("Conectar ao salvar"), label: "Marque para **abrir a sessão** assim que salvar." },
      ],
      notes: [{ kind: "dica", text: "Os campos com **Herdar da pasta** pegam o valor definido pela pasta. Veja o capítulo *Pastas que passam valores adiante*." }],
    });

    await labeled(dlg, "Nome").fill("app-01");
    await labeled(dlg, "Host").fill("10.50.0.7");
    await dlg.getByRole("tab", { name: "Acesso" }).click();
    await field(dlg, "Usuário").fill("suporte");
    await dlg.locator('input[type="password"]').fill("senha-do-servidor");
    await m.step(page, {
      title: "Preenchendo os dados",
      text: `Preencha o nome e o host (aba **Geral**) e o usuário (aba **Acesso**), com a **porta** do SSH (22 é a padrão) e a **forma de autenticação**: senha, chave privada, agente SSH ou interativa (servidores com código de verificação). Em **Senha**, digite a senha do servidor: ela é guardada no **cofre criptografado** e nunca aparece em arquivos de configuração.`,
      shot: "preenchido",
      crop: dlg,
      callouts: [
        { target: field(dlg, "Usuário"), label: "**Usuário** com que você entra." },
        { target: field(dlg, "Porta"), label: "**Porta** do SSH." },
        { target: dlg.locator(".seg").first(), label: "**Forma de autenticação**." },
        { target: dlg.locator('input[type="password"]'), label: "A senha fica no cofre; o campo mostra só pontos." },
      ],
      notes: [{ kind: "atencao", text: "Para guardar uma senha, o cofre precisa estar **aberto**. Se estiver bloqueado, o aplicativo pede a senha mestra antes de salvar." }],
    });

    await dlg.getByRole("button", { name: "Chave privada" }).click();
    await m.step(page, {
      title: "Autenticação por chave privada",
      text: `Se o servidor usa **chave SSH**, escolha **Chave privada** e clique em **Escolher…** para selecionar o arquivo (por exemplo, \`~/.ssh/id_ed25519\`). Se a chave tem frase-senha, o aplicativo pergunta quando você conecta; a frase **não é gravada**.`,
      shot: "chave",
      crop: dlg,
      callouts: [{ target: dlg.getByRole("button", { name: "Escolher…" }), label: "Seleciona o arquivo da chave privada." }],
    });

    await dlg.getByRole("button", { name: "Agente SSH" }).click();
    await m.step(page, {
      title: "Autenticação pelo agente SSH",
      text: `Com o **Agente SSH**, o aplicativo usa as chaves que já estão carregadas no agente do seu sistema (\`ssh-add\`). Não é preciso informar senha nem arquivo.`,
      shot: "agente",
      crop: dlg,
      callouts: [{ target: dlg.getByText("Usa as chaves carregadas no agente"), label: "Explicação do modo agente." }],
      notes: [{ kind: "dica", text: "No **Windows**, o aplicativo usa o serviço **OpenSSH Authentication Agent** (inicie-o em *Serviços* e carregue a chave com `ssh-add`) ou o **Pageant**. Se nenhum estiver ativo, a mensagem de erro diz o que fazer." }],
    });

    await dlg.getByRole("button", { name: "Senha" }).first().click();
    await dlg.getByRole("button", { name: "Salvar", exact: true }).click();
    await expect(treeRow(page, "app-01")).toBeVisible();
    await expect(statusBar(page)).toContainText("app-01");
    await m.step(page, {
      title: "Conexão salva",
      text: `A conexão aparece na árvore e a barra de estado confirma. Para abrir, dê **dois cliques** no nome.`,
      shot: "salva",
      crop: [treeRow(page, "Produção"), treeRow(page, "app-01")],
      callouts: [{ target: treeRow(page, "app-01"), at: "tr", label: "A nova conexão na árvore. A barra de estado, no rodapé, confirma: **“app-01” salvo**." }],
    });
  },
};
export default chapter;
