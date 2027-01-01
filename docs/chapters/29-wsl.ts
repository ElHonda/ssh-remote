import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { modal, ready, treeRow } from "../lib/actions";

const chapter: Chapter = {
  id: "wsl",
  title: "WSL e terminal local",
  intro: `Além das conexões SSH, o aplicativo abre **um shell deste computador** e, no **Windows**, **uma distribuição do WSL** (Ubuntu, Debian…), **sem SSH**: ela vira uma conexão como as outras, com pasta, cor e nome, e também aparece como **origem na tela de arquivos**.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);

    // Cadastro: tipo WSL, com a distribuição descoberta no computador.
    await page.getByTitle("Nova conexão").click();
    const dlg = modal(page);
    await expect(dlg.getByRole("heading", { name: "Nova conexão" })).toBeVisible();
    await dlg.getByLabel("Nome").fill("ubuntu-dev");
    await dlg.getByLabel("Protocolo").selectOption("wsl");
    await expect(dlg.getByLabel("Distribuição do WSL")).toHaveValue("Ubuntu");
    await m.step(page, {
      title: "Cadastrando uma distribuição do WSL",
      text: `Em **Nova conexão**, troque o **Protocolo** para **WSL (neste computador)**. No lugar do host aparece a lista das **distribuições instaladas** (o aplicativo lê isso do próprio Windows, só leitura), e a **padrão** vem marcada. As abas **Acesso** e **Túneis** somem: não há usuário, senha, chave nem salto, porque tudo acontece **neste computador**. Nome, pasta, cor, terminal e logs funcionam como nas outras conexões.`,
      shot: "cadastro",
      crop: dlg,
      callouts: [
        { target: dlg.getByLabel("Protocolo"), at: "bl", label: "**WSL** aparece só no Windows com o WSL instalado." },
        { target: dlg.getByLabel("Distribuição do WSL"), at: "bl", label: "A **distribuição**, lida do Windows." },
      ],
      notes: [{ kind: "dica", text: "Em **Linux e macOS** (ou no Windows sem o WSL) a opção **WSL** não aparece. As conexões WSL já salvas continuam na lista, mas só abrem no Windows." }],
    });
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(dlg).toBeHidden();

    // Abrir o shell da distribuição.
    await treeRow(page, "ubuntu-dev").dblclick();
    await expect(page.locator(".xterm-rows").last()).toContainText("$");
    await m.step(page, {
      title: "Abrindo o shell da distribuição",
      text: `Dê **dois cliques** na conexão: abre uma **aba com o shell da distribuição** (\`wsl.exe -d <distribuição>\`), com busca, cores, **F2** para renomear e **log da sessão** como as demais. Não pede o cofre. O selo **WSL** na árvore a distingue das conexões SSH.`,
      shot: "shell",
      callouts: [
        { target: treeRow(page, "ubuntu-dev").locator(".badge"), at: "br", label: "O selo **WSL**." },
        { target: page.locator(".dv-tab", { hasText: "ubuntu-dev" }).first(), label: "A **aba** do shell da distribuição." },
      ],
      notes: [{ kind: "atencao", text: "O shell roda **como o seu usuário, neste computador**: o que você digita vale de verdade. O aplicativo só abre o shell quando você pede. Se a distribuição estiver parada, o Windows a **liga** ao abrir." }],
    });

    // Arquivos da distribuição.
    await treeRow(page, "ubuntu-dev").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Abrir arquivos (WSL)" }).click();
    const right = page.getByRole("region", { name: /Painel direito/ });
    await expect(right.getByRole("grid", { name: "Arquivos" })).toBeVisible();
    await expect(right.locator('[data-name="projeto"]')).toBeVisible();
    await m.step(page, {
      title: "Arquivos da distribuição",
      text: `**Abrir arquivos (WSL)** abre direto a visão em **dois painéis**: **este computador** à esquerda e a **distribuição** à direita, com os **caminhos como no Linux** (\`/home/…\`). Dá para **copiar, mover, renomear, apagar e criar pastas** entre os lados, e a distribuição também é uma **origem** na lista de qualquer painel. A **lista simples** (botão **Lista**) é das conexões SSH e fica desativada aqui. Os arquivos são lidos pelo **caminho de rede do Windows** (\`\\\\wsl.localhost\\<distribuição>\`): sem SFTP, sem cofre e sem servidor SSH dentro da distribuição.`,
      shot: "arquivos",
      crop: page.locator(".commander"),
      callouts: [
        { target: right.getByLabel(/Origem do painel/), at: "bl", label: "A **distribuição** como origem." },
      ],
      notes: [
        { kind: "dica", text: "**Permissões…** funciona: o aplicativo roda o \`chmod\` **dentro da distribuição**, só quando você confirma. A lista **não mostra** as permissões (o caminho de rede do Windows não as expõe)." },
        { kind: "atencao", text: "Pastas muito grandes são **mais lentas** que no disco do Windows, e abrir a distribuição pelos arquivos também a **liga** se ela estiver parada. Mexer em arquivos do Linux pelo Windows com outros programas pode corromper permissões: prefira este painel ou o próprio shell." },
      ],
    });

    // Terminal local.
    const btn = page.getByRole("button", { name: "Shell local (bash)", exact: true });
    await btn.click();
    await expect(page.locator(".dv-tab", { hasText: "Shell local" })).toHaveCount(1);
    await m.step(page, {
      title: "Terminal local",
      text: `O botão **terminal** da barra lateral abre um **shell deste computador** sem conexão salva: **Terminal local** no Windows (PowerShell, ou o Prompt de Comando se não houver) e **Shell local** (o seu \`$SHELL\`) no Linux e no macOS. Veja também o capítulo *Sessões, abas e painéis*.`,
      shot: "terminal-local",
      callouts: [{ target: btn, at: "tr", label: "**Terminal local** (Windows) ou **Shell local** (Linux e macOS)." }],
    });
  },
};

export default chapter;
