import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { IMPORT_TREE, labSeed } from "../lib/seeds";
import { answerPicker, ready, statusBar, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "importar",
  title: "Importando do mRemoteNG",
  intro: `Se você vem do mRemoteNG, não precisa recadastrar nada: exporte as conexões de lá e importe aqui. O aplicativo traz **pastas, endereços, usuários e senhas** e entende a herança de pastas do mRemoteNG.`,
  async run(m) {
    const page = await m.open(labSeed({ importTree: IMPORT_TREE, importSkipped: 2, importFolderDefaults: 0 }), { width: 1280, height: 900 });
    await ready(page);

    await page.getByTitle("Importar do mRemoteNG").click();
    await answerPicker(page, "/home/usuario/exportacao-mremoteng.xml");
    const dlg = page.locator(".modal").first();
    await expect(dlg.getByRole("heading", { name: "Senha mestra do mRemoteNG" })).toBeVisible();
    await m.step(page, {
      title: "Escolha o arquivo e informe a senha mestra",
      text: `Clique em **Importar do mRemoteNG** (a seta para cima, na barra de ferramentas) e escolha o arquivo exportado pelo mRemoteNG (\`.xml\`). Se o arquivo usa uma **senha mestra própria**, digite-a; se usa a senha padrão do mRemoteNG, deixe em branco e clique em **Continuar**.`,
      shot: "senha-mestra",
      crop: dlg,
      callouts: [{ target: dlg.getByPlaceholder("Senha"), label: "Senha mestra **do arquivo do mRemoteNG** (em branco = senha padrão)." }],
      notes: [{ kind: "dica", text: "Não confunda com a senha mestra **deste** aplicativo (o cofre). Esta é só para ler o arquivo do mRemoteNG." }],
    });

    await dlg.getByPlaceholder("Senha").fill("errada");
    await dlg.getByRole("button", { name: "Continuar" }).click();
    await expect(dlg.getByText("senha mestra incorreta")).toBeVisible();
    await m.step(page, {
      title: "Senha do arquivo incorreta",
      text: `Se a senha não abrir o arquivo, o aplicativo avisa na mesma janela e você pode tentar de novo. **Nada é importado** até você confirmar a prévia.`,
      shot: "senha-errada",
      crop: dlg,
      callouts: [{ target: dlg.getByText("senha mestra incorreta"), label: "Aviso de senha incorreta." }],
    });

    await dlg.getByPlaceholder("Senha").fill("");
    await dlg.getByRole("button", { name: "Continuar" }).click();
    const prev = page.getByRole("dialog", { name: "Importar do mRemoteNG" });
    await expect(prev).toBeVisible();
    await expect(prev).toContainText("3 conexões novas");
    await m.step(page, {
      title: "A prévia da importação",
      text: `Antes de gravar, o aplicativo mostra **o que vai acontecer**: quantas conexões e pastas são novas, quantas já existem e quantas senhas irão para o cofre. Você escolhe o modo:`,
      shot: "previa",
      crop: prev,
      callouts: [
        { target: prev.getByRole("radiogroup"), label: "**Modo**: *Só adicionar o novo* (seguro) ou *Adicionar e atualizar*." },
        { target: prev.locator(".import-summary"), label: "**Resumo** do que será feito." },
        { target: prev.getByRole("button", { name: "Importar" }), label: "Confirma e grava." },
      ],
      notes: [
        { kind: "dica", text: "**Só adicionar o novo** não mexe em nada que já existe aqui. **Adicionar e atualizar** também corrige nome, endereço, porta, usuário e herança dos itens que já existem, mantendo o que só existe neste aplicativo (chave, agente, jump host, reconexão automática)." },
      ],
    });

    await prev.getByRole("button", { name: "Importar" }).click();
    await expect(treeRow(page, "Infraestrutura (mRemoteNG)")).toBeVisible();
    await expect(statusBar(page)).toContainText("Importação");
    await m.step(page, {
      title: "Importado",
      text: `As pastas e conexões aparecem na árvore, e a barra de estado resume o resultado. As senhas foram guardadas no cofre e nenhuma conexão de outro tipo (RDP, VNC…) é trazida: este aplicativo é só para SSH.`,
      shot: "resultado",
      crop: [treeRow(page, "Produção"), treeRow(page, "cache")],
      callouts: [{ target: treeRow(page, "Infraestrutura (mRemoteNG)"), at: "tr", label: "A pasta importada, com as conexões de dentro." }],
    });

    await page.getByTitle("Importar do mRemoteNG").click();
    await answerPicker(page, "/home/usuario/exportacao-mremoteng.xml");
    await page.getByRole("dialog").or(page.locator(".modal")).first().getByRole("button", { name: "Continuar" }).click();
    await expect(page.getByRole("dialog", { name: "Importar do mRemoteNG" })).toContainText("Nada a importar");
    await m.step(page, {
      title: "Importar de novo é seguro",
      text: `Os itens do mRemoteNG têm identificadores estáveis, então **importar o mesmo arquivo outra vez não duplica nada**: o aplicativo reconhece o que já existe. Se houver novidades no arquivo, só elas entram.`,
      shot: "reimportar",
      crop: page.getByRole("dialog", { name: "Importar do mRemoteNG" }),
      callouts: [{ target: page.locator(".import-summary"), label: "Nada novo: o botão **Importar** fica desabilitado." }],
    });
  },
};
export default chapter;
