import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import type { Chapter } from "../lib/manual";
import { labSeed } from "../lib/seeds";
import { answerPicker, openSession, ready, treeRow } from "../lib/actions";

const TOKYO = readFileSync(new URL("../temas/tokyo-night.sshr-theme.json", import.meta.url), "utf8");

const chapter: Chapter = {
  id: "temas",
  title: "Temas da interface (e temas externos)",
  intro: `Além de claro e escuro, o aplicativo tem **temas completos** (Dracula, Nord, Solarized, Gruvbox, One Dark, Monokai, GitHub…), um **tema personalizado** em que você escolhe as cores e a possibilidade de **importar temas** de arquivos. O tema muda **a interface inteira** (árvore, menus, diálogos, abas). O **esquema de cores do terminal** continua sendo uma escolha à parte.`,
  async run(m) {
    const page = await m.open(labSeed());
    await ready(page);
    await openSession(page, "web-01");
    await page.getByRole("button", { name: "Preferências" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    const grid = prefs.getByRole("radiogroup", { name: "Tema da interface" });
    // O restante do manual é fotografado no tema escuro; aqui estão as mesmas telas no claro.
    await grid.getByRole("radio", { name: "SSH Remote (claro)", exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe("light");
    await page.keyboard.press("Escape");
    await expect(prefs).toBeHidden();
    await m.step(page, {
      title: "O tema claro",
      text: `As capturas deste manual usam o **tema escuro**, mas **tudo vale igual no claro**: **SSH Remote (claro)** troca a interface inteira (e o terminal, no esquema **Automático**). O botão de **sol/lua** na barra de ferramentas alterna entre os dois sem abrir as Preferências.`,
      shot: "claro",
      callouts: [
        { target: page.getByRole("button", { name: "Alternar tema" }), at: "bl", label: "**Sol/lua**: alterna claro e escuro." },
        { target: treeRow(page, "web-01"), at: "tr", label: "A árvore de conexões, no tema claro." },
      ],
    });
    await treeRow(page, "web-01").hover();
    await treeRow(page, "web-01").getByTitle("Editar").click();
    const lightDlg = page.locator(".modal").first();
    await expect(lightDlg).toBeVisible();
    await m.step(page, {
      title: "Um diálogo no tema claro",
      text: `Os diálogos, menus, o seletor de arquivos e o terminal seguem o mesmo tema. Os **destaques** (verde de conectado, vermelho de erro, âmbar de aviso) mantêm **contraste suficiente** nos dois.`,
      shot: "claro-dialogo",
      crop: lightDlg,
    });
    await lightDlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(lightDlg).toBeHidden();
    await page.getByRole("button", { name: "Preferências" }).click();
    await expect(prefs).toBeVisible();

    await grid.getByRole("radio", { name: "Nord", exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.uiTheme)).toBe("nord");
    await m.step(page, {
      title: "Escolhendo um tema",
      text: `Em **Preferências > Aparência**, a lista **Tema da interface** mostra uma **amostra** de cada tema (fundo, painel, destaque e texto). Clique para aplicar: vale **na hora**, em todas as janelas, e fica guardado. **Sistema** segue o tema do computador (SSH Remote escuro ou claro). O botão **sol/lua** da barra alterna para o **par claro/escuro** da família (por exemplo, Solarized escuro ⇄ claro); um tema que só existe escuro alterna para o SSH Remote claro.`,
      shot: "escolher",
      crop: prefs,
      callouts: [{ target: grid.getByRole("radio", { name: "Nord", exact: true }), at: "tl", label: "O tema escolhido: a interface toda muda." }],
      notes: [{ kind: "dica", text: "O esquema **Automático** do terminal segue só o **tipo** do tema (claro ou escuro): escolher Nord na interface não troca as cores do terminal. Para um terminal igual, escolha o esquema de mesmo nome em **Esquema de cores**." }],
    });

    await grid.getByRole("radio", { name: "Personalizado", exact: true }).click();
    const custom = prefs.getByRole("group", { name: "Tema personalizado" });
    await expect(custom).toBeVisible();
    await custom.getByLabel("Cor de fundo").fill("#fffbe6");
    await custom.getByLabel("Cor do texto").fill("#f4f0dc");
    await custom.getByLabel("Cor de destaque").fill("#0b5fff");
    await custom.getByLabel("Tipo do tema personalizado").selectOption("light");
    await expect(custom.getByRole("status")).toContainText("Ajustamos");
    await m.step(page, {
      title: "Tema personalizado",
      text: `**Personalizado** deixa você escolher o **tipo** (claro ou escuro) e três cores: **fundo**, **texto** e **destaque**. O aplicativo **deriva o resto** da paleta (painéis, bordas, estados de sucesso/aviso/erro). Se as cores escolhidas deixariam algo **ilegível** (aqui, texto quase da cor do fundo), ele **ajusta sozinho** e avisa o que mudou. **Restaurar** volta às cores iniciais.`,
      shot: "personalizado",
      crop: prefs,
      callouts: [{ target: custom, at: "tl", label: "Três cores e o tipo; o resto é derivado e fica sempre legível." }],
    });

    await page.evaluate((json) => {
      (window as unknown as { __mock: { setExport(p: string, t: string): void } }).__mock.setExport("/home/usuario/tokyo-night.sshr-theme.json", json);
    }, TOKYO);
    await prefs.getByRole("button", { name: "Importar tema…" }).click();
    await answerPicker(page, "/home/usuario/tokyo-night.sshr-theme.json");
    await expect(grid.getByRole("radio", { name: "Tokyo Night", exact: true })).toBeVisible();
    await grid.getByRole("radio", { name: "Tokyo Night", exact: true }).click();
    await m.step(page, {
      title: "Importando um tema",
      text: `**Importar tema…** lê um arquivo de cores e o coloca na **pasta de temas** (**Abrir pasta de temas** mostra onde fica; você também pode copiar arquivos para lá). Os temas importados aparecem na lista com o selo **externo** e têm o botão **Remover**. Se o arquivo trouxer as **cores do terminal**, elas viram um **esquema extra** em *Esquema de cores* (só é usado se você escolher). Formatos aceitos: **.json do SSH Remote**, esquemas do **Windows Terminal** (.json), **Base16** (.yaml) e **iTerm2** (.itermcolors).`,
      shot: "importar",
      crop: prefs,
      callouts: [
        { target: prefs.getByRole("button", { name: "Importar tema…" }), at: "tl", label: "Escolha o arquivo do tema." },
      ],
      notes: [
        { kind: "atencao", text: "Um tema é **só um arquivo de cores**: nada nele é executado, e o aplicativo só usa cores validadas (arquivos acima de 256 KB ou com cores inválidas são recusados com o motivo)." },
        { kind: "dica", text: "**Formato próprio:** um `.json` com `format: \"ssh-remote-theme\"`, `version: 1`, `name`, `kind` (`dark` ou `light`), `ui` (`bg`, `fg` e `accent` obrigatórios; `surface`, `elevated`, `hover`, `line`, `muted`, `ok`, `err`, `warn` e `folder` opcionais) e, se quiser, `terminal` com as 20 cores (`background`, `foreground`, `cursor`, `selectionBackground`, as oito normais e as oito `bright*`). Cores em `#rgb` ou `#rrggbb`. Há exemplos prontos e a descrição completa na pasta `docs/temas` do repositório." },
        { kind: "dica", text: "Se o texto ou o destaque do tema não tiverem **contraste** suficiente com o fundo, o aplicativo os ajusta para o tema continuar legível." },
      ],
    });
  },
};
export default chapter;
