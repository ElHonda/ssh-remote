import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { answerPicker, ready, statusBar, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "importar-ssh-config",
  title: "Importando do ~/.ssh/config",
  intro: `Se você já usa o **OpenSSH**, os seus hosts provavelmente estão no arquivo \`~/.ssh/config\`. O aplicativo lê esse arquivo e transforma cada **Host** numa conexão, com a mesma lógica do OpenSSH: o **primeiro valor** de cada opção vale, e blocos como \`Host *\` aplicam-se aos hosts que casam.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);

    const button = page.getByRole("button", { name: "Importar do ~/.ssh/config" });
    await button.click();
    await answerPicker(page, "/home/usuario/.ssh/config");
    const dlg = page.getByRole("dialog", { name: "Importar do ~/.ssh/config" });
    await expect(dlg).toContainText("3 avisos para revisar");
    await m.step(page, {
      title: "A prévia da importação",
      text: `Clique em **Importar do ~/.ssh/config** (o ícone de arquivo, na barra de ferramentas) e escolha o arquivo: o seletor já abre em \`~/.ssh/config\`, se ele existir. Antes de gravar, o aplicativo mostra **o que vai acontecer** e, principalmente, os **avisos**: o que ele ignorou ou aproximou. Como o arquivo não guarda senhas, o cofre **não** é usado.`,
      shot: "previa",
      crop: dlg,
      callouts: [
        { target: dlg.locator(".import-warnings summary"), at: "tl", label: "**Avisos** para revisar antes de importar." },
        { target: dlg.getByRole("button", { name: "Importar", exact: true }), at: "tl", label: "Grava as conexões novas." },
      ],
      notes: [{ kind: "dica", text: "Reimportar é seguro: os itens ganham identificadores estáveis, então o que já existe **não é duplicado**. Em **Adicionar e atualizar**, nome, endereço, porta e usuário são atualizados; chave, jump host e reconexão que você ajustou aqui são mantidos." }],
    });

    await dlg.getByRole("button", { name: "Importar", exact: true }).click();
    await expect(treeRow(page, "app-prod")).toBeVisible();
    await expect(statusBar(page)).toContainText("Importação: 3 conexões novas e 1 pasta");
    await m.step(page, {
      title: "O resultado",
      text: `Os hosts entram numa pasta chamada **~/.ssh/config**. \`HostName\`, \`User\`, \`Port\` e \`IdentityFile\` viram o endereço, o usuário, a porta e a **chave privada**; \`ProxyJump\` vira o **jump host** da conexão. Sem \`IdentityFile\`, a conexão fica com a autenticação **Interativa** (o servidor pergunta a senha ou o código); se você usa o agente SSH, troque para **Agente** em **Editar**.`,
      shot: "resultado",
      crop: [treeRow(page, "Produção"), treeRow(page, "staging")],
      callouts: [
        { target: treeRow(page, "~/.ssh/config"), at: "tr", label: "Pasta criada pela importação." },
        { target: treeRow(page, "app-prod"), at: "tr", label: "`ProxyJump bastion` virou o jump host desta conexão." },
      ],
      notes: [
        { kind: "atencao", text: "O que o aplicativo **não** representa é avisado, não escondido: `ProxyCommand`, blocos `Match`, `ProxyJump` com vários saltos (só o último é usado) e saltos que não são um `Host` do arquivo." },
      ],
    });
  },
};
export default chapter;
