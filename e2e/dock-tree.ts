/**
 * E2E no navegador (Chromium + backend simulado do manual) para o que depende de arrastar e soltar:
 * mover na árvore, soltar uma conexão na área de painéis, painéis flutuantes e duplicação.
 * Uso: `mise run test:e2e` (faz o build antes). Não toca em nenhum host real.
 */
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { expect } from "@playwright/test";
import { serveDist } from "../docs/lib/server";
import { LAB_ROOTS, LAB_SECRETS, VAULT_PASSWORD, NO_INHERIT, folder, conn } from "../docs/lib/seeds";
import { ready, unlockVault, treeRow, openSession, typeCommand } from "../docs/lib/actions";

const MOCK_JS = readFileSync(resolve(import.meta.dirname, "..", "docs", "mock", "tauri-mock.js"), "utf8");
const server = await serveDist(resolve(import.meta.dirname, "..", "dist"));
const browser = await chromium.launch();

type N = { id: string; name: string; kind: string; children?: N[]; secret_ref?: string | null; color?: string | null };
const disk = (page: Page) =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem("__mock_state__") ?? "{}") as {
    roots: N[]; secrets: Record<string, string>;
    /** Sincronização por pasta compartilhada (null/ausente = desligada). */
    sync?: { dir?: string; last_sync?: string | null } | null;
    settings?: { confirm_close_session: boolean; theme?: string; terminal_scheme?: string; terminal_font_size?: number; terminal_font_family?: string; terminal_mouse?: string; terminal_clipboard?: boolean; terminal_force_select?: boolean; session_log?: boolean; log_format?: string; log_dir?: string };
  });
/**
 * Responde ao seletor de arquivos do aplicativo (`.file-picker`): digita o caminho no campo «Caminho» e confirma.
 * Arquivo: o Enter já escolhe; pasta: o Enter vai até ela e «Escolher pasta» a escolhe; gravar: preenche o nome e «Salvar»
 * (aceitando substituir, se o arquivo já existe).
 */
async function answerPicker(page: Page, path: string): Promise<void> {
  const picker = page.locator(".file-picker");
  await expect(picker).toBeVisible();
  const kind = await picker.getAttribute("data-kind");
  const field = picker.getByLabel("Caminho");
  await expect(field).not.toHaveValue(""); // o seletor já abriu a pasta inicial (senão ela sobrescreveria o que digitamos)
  await field.fill(path);
  await field.press("Enter");
  if (kind === "dir") {
    await expect(field).toHaveValue(path);
    await picker.getByRole("button", { name: "Escolher pasta" }).click();
  } else if (kind === "save") {
    await expect(picker.getByLabel("Nome do arquivo")).toHaveValue(path.slice(path.lastIndexOf("/") + 1));
    await picker.getByRole("button", { name: "Salvar" }).click();
    const overwrite = page.getByRole("alertdialog", { name: "Substituir o arquivo?" });
    await page.waitForTimeout(150);
    if (await overwrite.count()) await overwrite.getByRole("button", { name: "Substituir" }).click();
  }
  await expect(picker).toHaveCount(0);
}

const find = (ns: N[], f: (n: N) => boolean): N | undefined => {
  for (const n of ns) { if (f(n)) return n; const r = n.children && find(n.children, f); if (r) return r; }
};

/** Conexões e senhas extras para os cenários que precisam delas (a árvore dos demais não muda). */
interface Extra {
  roots?: unknown[];
  secrets?: Record<string, string>;
  /** Mensagem de erro do cofre do sistema (simula Secret Service indisponível). */
  keyringFails?: string;
  /** Snippets já salvos. */
  snippets?: unknown[];
  /** Histórico de comandos lembrados já existente (escopo -> comandos). */
  history?: Record<string, { c: string; n: number; t: number; p?: boolean }[]>;
}

/** Conexão de teste que usa autenticação interativa (o servidor simulado pede senha e código 2FA). */
const twoFactor = (o: Record<string, unknown> = {}) => ({
  kind: "connection", id: "vpn-2fa", name: "vpn-2fa", host: "203.0.113.20", port: 22, user: "admin", protocol: "ssh2", description: "", panel: "",
  secret_ref: null, key_path: null, use_agent: false, interactive: true, jump_host: null, auto_reconnect: false, inherit: { ...NO_INHERIT }, ...o,
});

async function open(extra: Extra = {}): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "pt-BR" });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  (page as Page & { __errors: string[] }).__errors = errors;
  await page.addInitScript(`window.__MOCK_SEED__ = ${JSON.stringify({ roots: [...LAB_ROOTS, ...(extra.roots ?? [])], secrets: { ...LAB_SECRETS, ...(extra.secrets ?? {}) }, vaultExists: true, vaultPassword: VAULT_PASSWORD, ...(extra.keyringFails ? { keyringFails: extra.keyringFails } : {}), ...(extra.snippets ? { snippets: extra.snippets } : {}), ...(extra.history ? { history: extra.history } : {}) })};`);
  await page.addInitScript({ content: MOCK_JS });
  await page.goto(server.url);
  await page.waitForSelector(".sidebar");
  await ready(page);
  return page;
}

const tabs = (page: Page, name: string) => page.locator(".dv-tab", { hasText: name });
const results: string[] = [];
async function scenario(name: string, fn: (page: Page) => Promise<void>, extra?: Extra) {
  // E2E_ONLY="texto" roda só os cenários cujo nome contém o texto (para depurar um deles).
  if (process.env.E2E_ONLY && !name.includes(process.env.E2E_ONLY)) return;
  const page = await open(extra);
  try {
    await fn(page);
    const errs = (page as Page & { __errors: string[] }).__errors;
    expect(errs, "erros de JavaScript").toEqual([]);
    results.push(`✓ ${name}`);
  } catch (e) {
    await page.screenshot({ path: `e2e-falha-${results.length}.png` }).catch(() => undefined);
    results.push(`✗ ${name}\n    ${(e as Error).message.split("\n").slice(0, 26).join("\n    ")}`);
    process.exitCode = 1;
  } finally {
    await page.context().close();
  }
}

try {
  await scenario("arrastar uma conexão da raiz para dentro de uma pasta (U6)", async (page) => {
    await treeRow(page, "bastiao").dragTo(treeRow(page, "Homologação"));
    await expect.poll(async () => {
      const { roots } = await disk(page);
      const hml = find(roots, (n) => n.id === "hml");
      return hml?.children?.some((c) => c.id === "bastiao");
    }, { message: "bastiao deveria estar dentro de Homologação" }).toBe(true);
    expect((await disk(page)).roots.some((n) => n.id === "bastiao")).toBe(false);
  });

  await scenario("soltar uma conexão da árvore na área vazia abre a sessão (U3)", async (page) => {
    await treeRow(page, "web-01").dragTo(page.locator(".dock-body"));
    await expect(tabs(page, "web-01")).toHaveCount(1);
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$");
  });

  await scenario("soltar na borda direita de um painel divide a tela (U3)", async (page) => {
    await openSession(page, "web-01");
    const box = (await page.locator(".dv-groupview").first().boundingBox())!;
    await treeRow(page, "web-02").dragTo(page.locator(".dv-groupview").first(), { targetPosition: { x: box.width - 20, y: box.height / 2 } });
    await expect(tabs(page, "web-02")).toHaveCount(1);
    await expect(page.locator(".dv-groupview")).toHaveCount(2);
  });

  await scenario("soltar no centro de um painel vira nova aba do mesmo grupo (U3)", async (page) => {
    await openSession(page, "web-01");
    const box = (await page.locator(".dv-groupview").first().boundingBox())!;
    await treeRow(page, "web-02").dragTo(page.locator(".dv-groupview").first(), { targetPosition: { x: box.width / 2, y: box.height / 2 } });
    await expect(tabs(page, "web-02")).toHaveCount(1);
    await expect(page.locator(".dv-groupview")).toHaveCount(1);
  });

  await scenario("duplicar a sessão abre outra aba do mesmo host (U2)", async (page) => {
    await openSession(page, "web-01");
    await page.getByTitle("Duplicar sessão (nova aba no mesmo host)").click();
    await expect(tabs(page, "web-01")).toHaveCount(2);
    await expect(page.locator(".dv-groupview")).toHaveCount(1);
  });

  await scenario("destacar como painel flutuante e encaixar de volta (U1)", async (page) => {
    await openSession(page, "web-01");
    await page.getByTitle("Destacar como painel flutuante").click();
    await expect(page.locator(".dv-resize-container")).toHaveCount(1);
    await expect(page.getByTitle("Encaixar na grade")).toBeVisible();
    await page.getByTitle("Encaixar na grade").click();
    await expect(page.locator(".dv-resize-container")).toHaveCount(0);
    await expect(tabs(page, "web-01")).toHaveCount(1);
  });

  await scenario("o painel flutuante volta flutuando depois de reiniciar o app (U1)", async (page) => {
    await openSession(page, "web-01");
    await page.getByTitle("Destacar como painel flutuante").click();
    await expect(page.locator(".dv-resize-container")).toHaveCount(1);
    await page.waitForTimeout(1500); // o autosave do layout tem debounce
    await page.reload();
    await ready(page);
    await page.getByRole("button", { name: "Reabrir" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(1);
    await expect(page.locator(".dv-resize-container")).toHaveCount(1);
  });

  await scenario("duplicar uma conexão copia também a senha do cofre (U2)", async (page) => {
    await treeRow(page, "db-01").hover();
    await treeRow(page, "db-01").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Duplicar", exact: true }).click();
    await expect(treeRow(page, "db-01 (cópia)")).toBeVisible();
    const { roots, secrets } = await disk(page);
    const clone = find(roots, (n) => n.name === "db-01 (cópia)")!;
    expect(clone.id).not.toBe("db-01");
    expect(clone.secret_ref).toBe(clone.id);
    expect(secrets[clone.id]).toBe(secrets["db-01"]);
    // A cópia conecta sozinha (usa a senha copiada) e coexiste com o original.
    await openSession(page, "db-01 (cópia)");
    await openSession(page, "db-01");
    await expect(page.locator(".dv-tab", { hasText: /^db-01/ })).toHaveCount(2);
  });

  await scenario("duplicar uma pasta copia as conexões de dentro", async (page) => {
    await treeRow(page, "Produção").hover();
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Duplicar", exact: true }).click();
    await expect(treeRow(page, "Produção (cópia)")).toBeVisible();
    const { roots } = await disk(page);
    const clone = find(roots, (n) => n.name === "Produção (cópia)")!;
    expect(clone.children?.map((c) => c.name)).toEqual(["web-01", "web-02", "db-01"]);
  });

  // ---- abas: confirmar ao fechar, botão do meio, menu de contexto (U9, U10, U11) ----
  const confirm = (page: Page) => page.getByRole("heading", { name: "Fechar a sessão?" });
  const closeBtn = (page: Page, name: string) => tabs(page, name).first().getByRole("button", { name: /^Fechar/ });

  await scenario("fechar uma sessão ativa pede confirmação; cancelar mantém a aba (U9)", async (page) => {
    await openSession(page, "web-01");
    await closeBtn(page, "web-01").click();
    await expect(confirm(page)).toBeVisible();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(confirm(page)).toBeHidden();
    await expect(tabs(page, "web-01")).toHaveCount(1);
    await closeBtn(page, "web-01").click();
    await page.getByRole("button", { name: "Fechar sessão" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(0);
  });

  await scenario("\"não perguntar novamente\" vale para as próximas abas e sobrevive a reiniciar (U9)", async (page) => {
    await openSession(page, "web-01");
    await closeBtn(page, "web-01").click();
    await page.getByLabel("Não perguntar novamente").check();
    await page.getByRole("button", { name: "Fechar sessão" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(0);
    await expect.poll(async () => (await disk(page)).settings?.confirm_close_session).toBe(false);
    await openSession(page, "web-02");
    await closeBtn(page, "web-02").click();
    await expect(confirm(page)).toBeHidden();
    await expect(tabs(page, "web-02")).toHaveCount(0);
    // Reiniciar o app: a preferência continua valendo.
    await page.reload();
    await ready(page);
    await openSession(page, "web-01");
    await closeBtn(page, "web-01").click();
    await expect(confirm(page)).toBeHidden();
    await expect(tabs(page, "web-01")).toHaveCount(0);
  });

  await scenario("uma sessão já encerrada fecha sem perguntar (U9)", async (page) => {
    await openSession(page, "web-01");
    await typeCommand(page, "exit");
    await expect(page.locator(".session-bar")).toContainText("Sessão encerrada");
    await closeBtn(page, "web-01").click();
    await expect(confirm(page)).toBeHidden();
    await expect(tabs(page, "web-01")).toHaveCount(0);
  });

  await scenario("o botão do meio fecha a aba, com a mesma confirmação (U10)", async (page) => {
    await openSession(page, "web-01");
    await tabs(page, "web-01").first().click({ button: "middle" });
    await expect(confirm(page)).toBeVisible();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(1);
    await tabs(page, "web-01").first().click({ button: "middle" });
    await page.getByLabel("Não perguntar novamente").check();
    await page.getByRole("button", { name: "Fechar sessão" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(0);
    // Sem o aviso, o botão do meio fecha direto.
    await openSession(page, "web-01");
    await tabs(page, "web-01").first().click({ button: "middle" });
    await expect(tabs(page, "web-01")).toHaveCount(0);
  });

  await scenario("botão direito na aba: renomear, duplicar e fechar (U11)", async (page) => {
    await openSession(page, "web-01");
    await tabs(page, "web-01").first().click({ button: "right" });
    await expect(page.getByRole("menuitem")).toHaveText(["Renomear", "Duplicar", "Fechar"]);
    await page.getByRole("menuitem", { name: "Duplicar" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(2);

    await tabs(page, "web-01").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Renomear" }).click();
    await page.getByLabel("Nome da aba").fill("  logs do deploy ");
    await page.keyboard.press("Enter");
    await expect(tabs(page, "logs do deploy")).toHaveCount(1);

    await tabs(page, "logs do deploy").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Fechar" }).click();
    await expect(confirm(page)).toBeVisible();
    await page.getByRole("button", { name: "Fechar sessão" }).click();
    await expect(tabs(page, "logs do deploy")).toHaveCount(0);
  });

  await scenario("o nome da aba vazio volta ao da conexão e o personalizado sobrevive a reabrir (U11)", async (page) => {
    await openSession(page, "web-01");
    await tabs(page, "web-01").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Renomear" }).click();
    await page.getByLabel("Nome da aba").fill("produção");
    await page.keyboard.press("Enter");
    await expect(tabs(page, "produção")).toHaveCount(1);
    await page.waitForTimeout(1500); // autosave do layout
    await page.reload();
    await ready(page);
    await page.getByRole("button", { name: "Reabrir" }).click();
    await expect(tabs(page, "produção")).toHaveCount(1);

    await tabs(page, "produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Renomear" }).click();
    await page.getByLabel("Nome da aba").fill("   ");
    await page.keyboard.press("Enter");
    await expect(tabs(page, "web-01")).toHaveCount(1);
  });

  await scenario("o menu nativo (Voltar, Atualizar, Imprimir…) só existe nos campos de texto (U7)", async (page) => {
    await openSession(page, "web-01");
    // Um `contextmenu` cancelável por seletor; true = o app o cancelou (menu nativo suprimido).
    const prevented = (selectors: string[]) =>
      page.evaluate((sels) => sels.map((sel) => {
        const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
        document.querySelector(sel)!.dispatchEvent(ev);
        return ev.defaultPrevented;
      }), selectors);
    expect(await prevented(['[role="treeitem"]', ".dv-tab", ".status", ".sidebar", ".dock-body"])).toEqual([true, true, true, true, true]);
    // O terminal tem menu próprio (inclusive o textarea escondido do xterm); só os campos de texto mantêm o de edição.
    expect(await prevented([".xterm", ".xterm-helper-textarea"])).toEqual([true, true]);
    expect(await prevented([".search input"])).toEqual([false]);
  });

  // ---- cores e menus da árvore (U7, U8) ----
  const rowMenu = async (page: Page, name: string) => {
    await treeRow(page, name).click({ button: "right" });
    await expect(page.getByRole("menu")).toBeVisible();
  };
  const pickColor = (page: Page, label: string) => page.getByRole("menu").getByRole("radio", { name: label }).click();
  const colored = (page: Page, name: string) => treeRow(page, name).locator(".row").first();

  await scenario("botão direito numa conexão: menu com as ações e a paleta (U7)", async (page) => {
    await rowMenu(page, "web-01");
    await expect(page.getByRole("menuitem")).toHaveText(["Conectar", "Abrir arquivos (SFTP)", "Testar (só autentica)", "Duplicar", "Editar", "Exportar…", "Excluir"]);
    await expect(page.getByRole("menu").getByRole("radio")).toHaveCount(12); // Herdar + Nenhuma + 10 cores
    await page.getByRole("menuitem", { name: "Conectar" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(1);
    await page.keyboard.press("Escape");
  });

  await scenario("menu da conexão: duplicar, e Esc fecha o menu (U7)", async (page) => {
    await rowMenu(page, "hml-app");
    await page.getByRole("menuitem", { name: "Duplicar" }).click();
    await expect(treeRow(page, "hml-app (cópia)")).toBeVisible();
    // A exclusão pede confirmação num diálogo nativo do Tauri; aqui basta o item existir e o menu fechar com Esc.
    await rowMenu(page, "hml-app (cópia)");
    await expect(page.getByRole("menuitem", { name: "Excluir" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
  });

  await scenario("menu da pasta: nova conexão e subpasta já dentro dela, abrir todas (U7)", async (page) => {
    await rowMenu(page, "Homologação");
    await expect(page.getByRole("menuitem")).toHaveText(["Abrir todas", "Focar nesta pasta", "Nova conexão aqui", "Nova subpasta aqui", "Duplicar", "Editar", "Exportar…", "Excluir"]);
    await page.getByRole("menuitem", { name: "Nova conexão aqui" }).click();
    const dlg = page.locator(".modal").first();
    await expect(dlg.getByRole("heading", { name: "Nova conexão" })).toBeVisible();
    const sel = dlg.locator("label", { hasText: "Pasta" }).locator("select").first();
    expect(await sel.evaluate((e) => (e as HTMLSelectElement).selectedOptions[0].textContent)).toContain("Homologação");
    await dlg.getByRole("button", { name: "Cancelar" }).click();

    await rowMenu(page, "Produção");
    await page.getByRole("menuitem", { name: "Abrir todas" }).click();
    await expect(page.locator(".dv-tab")).toHaveCount(3);
  });

  await scenario("colorir pelo menu: a conexão ganha a cor, a aba e o painel mostram a faixa, e Herdar tira (U8)", async (page) => {
    await rowMenu(page, "web-01");
    await pickColor(page, "Verde");
    await expect(page.getByRole("menu")).toBeHidden();
    await expect(colored(page, "web-01")).toHaveClass(/colored/);
    await expect(colored(page, "web-01")).not.toHaveClass(/inherited/);
    await expect.poll(async () => find((await disk(page)).roots, (n) => n.id === "web-01")?.color).toBe("green");
    await openSession(page, "web-01");
    await expect(tabs(page, "web-01").first().locator(".tab-dot")).toHaveCount(1);
    const dot = await tabs(page, "web-01").first().locator(".tab-dot").evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(dot).toBe("rgb(74, 222, 128)"); // #4ade80
    await expect(page.locator(".pane.colored").first()).toBeVisible();
    await rowMenu(page, "web-01");
    await pickColor(page, "Herdar");
    await expect(colored(page, "web-01")).not.toHaveClass(/colored/);
    await expect(tabs(page, "web-01").first().locator(".tab-dot")).toHaveCount(0);
    await expect(page.locator(".pane.colored")).toHaveCount(0);
  });

  await scenario("a cor da pasta vale para as conexões em Herdar; Nenhuma bloqueia a herança (U8)", async (page) => {
    await rowMenu(page, "Produção");
    await pickColor(page, "Vermelho");
    await expect(colored(page, "web-02")).toHaveClass(/inherited/);
    await expect(colored(page, "db-01")).toHaveClass(/inherited/);
    await expect(colored(page, "hml-app")).not.toHaveClass(/colored/); // outra pasta, sem cor
    await rowMenu(page, "db-01");
    await pickColor(page, "Azul");
    await expect(colored(page, "db-01")).toHaveClass(/colored/);
    await expect(colored(page, "db-01")).not.toHaveClass(/inherited/);
    await expect(colored(page, "web-02")).toHaveClass(/inherited/);
    // A aba de uma conexão herdando mostra a cor da pasta.
    await openSession(page, "web-02");
    const dot = await tabs(page, "web-02").first().locator(".tab-dot").evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(dot).toBe("rgb(248, 113, 113)"); // #f87171
    await expect(page.locator(".pane.colored").first()).toBeVisible();
    // Nenhuma: sem cor mesmo dentro da pasta vermelha.
    await rowMenu(page, "web-02");
    await pickColor(page, "Nenhuma");
    await expect(colored(page, "web-02")).not.toHaveClass(/colored/);
    await expect.poll(async () => find((await disk(page)).roots, (n) => n.id === "web-02")?.color).toBe("none");
    await expect(tabs(page, "web-02").first().locator(".tab-dot")).toHaveCount(0);
    await expect(page.locator(".pane.colored")).toHaveCount(0);
  });

  await scenario("colorir pelo diálogo de edição e a cor sobrevive a reiniciar (U8)", async (page) => {
    await treeRow(page, "bastiao").hover();
    await treeRow(page, "bastiao").getByTitle("Editar").click();
    const dlg = page.locator(".modal").first();
    await dlg.getByRole("radio", { name: "Roxo" }).click();
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(colored(page, "bastiao")).toHaveClass(/colored/);
    await page.reload();
    await ready(page);
    await expect(colored(page, "bastiao")).toHaveClass(/colored/);
    expect(find((await disk(page)).roots, (n) => n.id === "bastiao")?.color).toBe("purple");
  });

  await scenario("duplicar uma conexão colorida mantém a cor (U8)", async (page) => {
    await rowMenu(page, "web-01");
    await pickColor(page, "Laranja");
    await rowMenu(page, "web-01");
    await page.getByRole("menuitem", { name: "Duplicar" }).click();
    await expect(colored(page, "web-01 (cópia)")).toHaveClass(/colored/);
  });

  // ---- redimensionar a janela (U14) ----
  await scenario("redimensionar a janela não cria barras de rolagem nem deixa o conteúdo vazar (U14)", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "web-02");
    const probe = () => page.evaluate(() => {
      const d = document.documentElement;
      const sb = document.querySelector(".sidebar")!.getBoundingClientRect();
      const tr = document.querySelector(".tree")!.getBoundingClientRect();
      const dk = document.querySelector(".dock-body")!.getBoundingClientRect();
      return {
        doc: [d.scrollWidth - innerWidth, d.scrollHeight - innerHeight],
        body: [document.body.scrollWidth - innerWidth, document.body.scrollHeight - innerHeight],
        sidebarBottom: sb.bottom - innerHeight,
        treeFits: tr.bottom <= innerHeight && tr.height > 0,
        dockRight: dk.right - innerWidth,
        dockBottom: dk.bottom - innerHeight,
      };
    });
    // Grande → pequena → grande → pequena de novo (maximizar, restaurar, minimizar…).
    for (const [w, h] of [[1920, 1080], [900, 600], [1600, 1000], [700, 500], [1280, 800], [1000, 700]]) {
      await page.setViewportSize({ width: w, height: h });
      await expect.poll(probe, { message: `${w}x${h}` }).toEqual({
        doc: [0, 0], body: [0, 0], sidebarBottom: 0, treeFits: true, dockRight: 0, dockBottom: 0,
      });
    }
  });

  await scenario("a árvore acompanha a altura da janela (mostra mais linhas quando cresce) (U14)", async (page) => {
    const rows = () => page.locator('[role="treeitem"]').count();
    await page.setViewportSize({ width: 1280, height: 300 });
    await expect.poll(rows).toBeLessThan(8); // 300px de janela não cabem as 8 linhas do laboratório
    await page.setViewportSize({ width: 1280, height: 1000 });
    await expect.poll(rows).toBe(8);
  });

  // ---- confirmações do app (U12) ----
  const dialog = (page: Page) => page.getByRole("alertdialog");
  const statusText = (page: Page) => page.locator(".status .text");

  await scenario("excluir uma conexão: foco em Cancelar, Esc cancela e confirmar exclui junto com a senha (U12)", async (page) => {
    await treeRow(page, "bastiao").hover();
    await treeRow(page, "bastiao").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Excluir", exact: true }).click();
    await expect(dialog(page).getByRole("heading", { name: "Excluir conexão?" })).toBeVisible();
    await expect(dialog(page)).toContainText("bastiao");
    await expect(dialog(page).getByRole("button", { name: "Cancelar" })).toBeFocused(); // Enter distraído não apaga
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(treeRow(page, "bastiao")).toBeVisible();

    await treeRow(page, "bastiao").click({ button: "right" });

    await page.getByRole("menuitem", { name: "Excluir", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Excluir" }).click();
    await expect(treeRow(page, "bastiao")).toBeHidden();
    await expect(statusText(page)).toContainText("excluído");
    expect((await disk(page)).secrets["bastiao"]).toBeUndefined();
  });

  await scenario("excluir uma pasta informa quantas conexões estão dentro (U12)", async (page) => {
    await rowMenu(page, "Produção");
    await page.getByRole("menuitem", { name: "Excluir" }).click();
    await expect(dialog(page).getByRole("heading", { name: "Excluir pasta?" })).toBeVisible();
    await expect(dialog(page)).toContainText("as 3 conexões que estão dentro dela");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(treeRow(page, "web-01")).toBeVisible();
  });

  await scenario("clicar fora da caixa cancela e Enter no botão focado também (U12)", async (page) => {
    await treeRow(page, "bastiao").hover();
    await treeRow(page, "bastiao").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Excluir", exact: true }).click();
    await page.locator(".modal-backdrop").click({ position: { x: 5, y: 5 } });
    await expect(dialog(page)).toBeHidden();
    await expect(treeRow(page, "bastiao")).toBeVisible();
    await treeRow(page, "bastiao").hover();
    await treeRow(page, "bastiao").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Excluir", exact: true }).click();
    await page.keyboard.press("Enter"); // foco em Cancelar: cancela
    await expect(dialog(page)).toBeHidden();
    await expect(treeRow(page, "bastiao")).toBeVisible();
  });

  await scenario("host desconhecido: mostra o fingerprint, recusar não confia e confiar segue o teste (U12)", async (page) => {
    await page.evaluate(() => (window as unknown as { __mock: { behavior(id: string, b: object): void } }).__mock.behavior("web-02", { unknownHost: true }));
    await treeRow(page, "web-02").hover();
    await treeRow(page, "web-02").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Testar (só autentica)", exact: true }).click();
    await expect(dialog(page).getByRole("heading", { name: "Host desconhecido" })).toBeVisible();
    await expect(dialog(page).locator(".confirm-detail code")).toContainText("SHA256:");
    await expect(dialog(page).getByRole("button", { name: "Cancelar" })).toBeFocused(); // nunca confia por padrão
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(statusText(page)).toContainText("host não confiado");

    await treeRow(page, "web-02").hover();
    await treeRow(page, "web-02").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Testar (só autentica)", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Confiar e continuar" }).click();
    await expect(statusText(page)).toContainText("web-02: autenticação OK");
  });

  await scenario("host desconhecido ao abrir uma sessão também usa a caixa do app (U12)", async (page) => {
    await page.evaluate(() => (window as unknown as { __mock: { behavior(id: string, b: object): void } }).__mock.behavior("web-02", { unknownHost: true }));
    await treeRow(page, "web-02").dblclick();
    await expect(dialog(page).getByRole("heading", { name: "Host desconhecido" })).toBeVisible();
    await dialog(page).getByRole("button", { name: "Confiar e continuar" }).click();
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$");
  });

  // ---- temas, esquemas do terminal e Preferências (U4, U5, U13) ----
  const themeOf = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme);
  const bgOf = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).backgroundColor);
  const prefs = (page: Page) => page.getByRole("dialog", { name: "Preferências" });
  const openPrefs = async (page: Page) => { await page.getByRole("button", { name: "Preferências" }).click(); await expect(prefs(page)).toBeVisible(); };

  await scenario("o botão de tema alterna escuro e claro, e a escolha sobrevive a reiniciar (U13)", async (page) => {
    expect(await themeOf(page)).toBe("dark");
    expect(await bgOf(page, ".sidebar")).toBe("rgb(15, 22, 38)"); // --surface escuro
    await page.getByRole("button", { name: "Alternar tema" }).click();
    await expect.poll(() => themeOf(page)).toBe("light");
    expect(await bgOf(page, ".sidebar")).toBe("rgb(255, 255, 255)"); // --surface claro
    await expect.poll(async () => (await disk(page)).settings?.theme).toBe("light");
    await page.reload();
    await ready(page);
    expect(await themeOf(page)).toBe("light");
    await page.getByRole("button", { name: "Alternar tema" }).click();
    await expect.poll(() => themeOf(page)).toBe("dark");
  });

  await scenario("Preferências: SSH Remote escuro e claro e Sistema (que acompanha o sistema ao vivo) (U13)", async (page) => {
    await openPrefs(page);
    await prefs(page).getByRole("radio", { name: "SSH Remote (claro)", exact: true }).click();
    await expect.poll(() => themeOf(page)).toBe("light");
    await prefs(page).getByRole("radio", { name: "Sistema", exact: true }).click();
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => themeOf(page)).toBe("dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => themeOf(page)).toBe("light"); // mudou o sistema, mudou o app
    await prefs(page).getByRole("radio", { name: "SSH Remote (escuro)", exact: true }).click();
    await expect.poll(() => themeOf(page)).toBe("dark");
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForTimeout(200);
    expect(await themeOf(page)).toBe("dark"); // escolha explícita ignora o sistema
    await page.keyboard.press("Escape");
    await expect(prefs(page)).toBeHidden();
  });

  await scenario("o esquema do terminal vale ao vivo para a sessão aberta e na amostra (U5)", async (page) => {
    await openSession(page, "web-01");
    expect(await bgOf(page, ".term-host")).toBe("rgb(10, 15, 28)"); // SSH Remote escuro (padrão)
    await openPrefs(page);
    await prefs(page).getByLabel("Esquema de cores").selectOption("dracula");
    expect(await bgOf(page, '[data-testid="scheme-preview"]')).toBe("rgb(40, 42, 54)");
    await expect.poll(() => bgOf(page, ".term-host")).toBe("rgb(40, 42, 54)");
    await expect.poll(async () => (await disk(page)).settings?.terminal_scheme).toBe("dracula");
    await prefs(page).getByLabel("Esquema de cores").selectOption("auto");
    await expect.poll(() => bgOf(page, ".term-host")).toBe("rgb(10, 15, 28)");
  });

  await scenario("'Automático' acompanha o tema, e um esquema escolhido vence o tema (U5)", async (page) => {
    await page.getByRole("button", { name: "Alternar tema" }).click(); // claro
    await openSession(page, "web-01");
    expect(await bgOf(page, ".term-host")).toBe("rgb(251, 252, 254)"); // SSH Remote claro
    await openPrefs(page);
    await prefs(page).getByLabel("Esquema de cores").selectOption("nord");
    await expect.poll(() => bgOf(page, ".term-host")).toBe("rgb(46, 52, 64)");
    expect(await themeOf(page)).toBe("light"); // a interface continua clara
  });

  /** Cor do texto e do fundo que o usuário realmente enxerga no terminal (primeiro fundo opaco acima do texto). */
  const visibleColors = (page: Page) => page.evaluate(`(() => {
    var rows = document.querySelector(".xterm-rows");
    var fg = getComputedStyle(rows).color;
    var e = rows, bg = "rgba(0, 0, 0, 0)";
    while (e) { var c = getComputedStyle(e).backgroundColor; if (c !== "rgba(0, 0, 0, 0)" && c !== "transparent") { bg = c; break; } e = e.parentElement; }
    return { fg: fg, bg: bg };
  })()`) as Promise<{ fg: string; bg: string }>;
  const lumOf = (css: string) => {
    const [r, g, b] = (css.match(/\d+/g) ?? ["0", "0", "0"]).slice(0, 3).map((n) => Number(n) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lumOf(a), lumOf(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

  await scenario("o terminal é sempre legível: o fundo visível é o do esquema (e há contraste) em qualquer tema da interface", async (page) => {
    await openSession(page, "web-01");
    for (const theme of ["dark", "light"] as const) {
      if ((await themeOf(page)) !== theme) await page.getByRole("button", { name: "Alternar tema" }).click();
      await expect.poll(() => themeOf(page)).toBe(theme);
      for (const [id, bg] of [["auto", theme === "dark" ? "rgb(10, 15, 28)" : "rgb(251, 252, 254)"], ["dracula", "rgb(40, 42, 54)"], ["sshr-light", "rgb(251, 252, 254)"], ["sshr-dark", "rgb(10, 15, 28)"]] as const) {
        await openPrefs(page);
        await prefs(page).getByLabel("Esquema de cores").selectOption(id);
        await page.keyboard.press("Escape");
        await expect.poll(async () => (await visibleColors(page)).bg).toBe(bg); // não o fundo da interface
        const { fg, bg: seen } = await visibleColors(page);
        expect(ratio(fg, seen), `${theme}/${id}: ${fg} sobre ${seen}`).toBeGreaterThan(4.5);
      }
    }
  });

  await scenario("tamanho da fonte do terminal: vale ao vivo, fica nos limites e persiste (U5)", async (page) => {
    await openSession(page, "web-01");
    const size = () => page.locator(".xterm-rows").last().evaluate((e) => getComputedStyle(e).fontSize);
    expect(await size()).toBe("13px");
    await openPrefs(page);
    const field = prefs(page).getByLabel("Tamanho da fonte");
    await field.fill("18");
    await expect.poll(size).toBe("18px");
    await field.fill("99"); // fora do limite: ignorado
    await page.waitForTimeout(200);
    expect(await size()).toBe("18px");
    await expect.poll(async () => (await disk(page)).settings?.terminal_font_size).toBe(18);
    await page.keyboard.press("Escape");
    // A sessão nova já nasce com o tamanho escolhido.
    await openSession(page, "web-02");
    await expect.poll(size).toBe("18px");
  });

  await scenario("família da fonte do terminal: vale ao vivo e persiste", async (page) => {
    await openSession(page, "web-01");
    const family = () => page.locator(".xterm-rows").last().evaluate((e) => getComputedStyle(e).fontFamily);
    await openPrefs(page);
    await prefs(page).getByLabel("Família da fonte").selectOption("Consolas");
    await expect.poll(async () => (await family()).toLowerCase()).toContain("consolas");
    await expect.poll(async () => (await disk(page)).settings?.terminal_font_family).toBe("Consolas");
    await page.keyboard.press("Escape");
  });

  await scenario("Preferências reativa o aviso de fechar sessão (U9)", async (page) => {
    await openSession(page, "web-01");
    await openPrefs(page);
    await page.getByRole("tab", { name: "Terminal" }).click();
    await prefs(page).getByLabel("Perguntar antes de fechar uma sessão ativa").uncheck();
    await expect.poll(async () => (await disk(page)).settings?.confirm_close_session).toBe(false);
    await page.keyboard.press("Escape");
    await tabs(page, "web-01").first().getByRole("button", { name: /^Fechar/ }).click();
    await expect(tabs(page, "web-01")).toHaveCount(0); // sem aviso

    await openSession(page, "web-01");
    await openPrefs(page);
    await page.getByRole("tab", { name: "Terminal" }).click();
    await prefs(page).getByLabel("Perguntar antes de fechar uma sessão ativa").check();
    await page.keyboard.press("Escape");
    await tabs(page, "web-01").first().getByRole("button", { name: /^Fechar/ }).click();
    await expect(page.getByRole("alertdialog").getByRole("heading", { name: "Fechar a sessão?" })).toBeVisible();
  });

  await scenario("abas, menus e caixas continuam legíveis no tema claro (U13)", async (page) => {
    await page.getByRole("button", { name: "Alternar tema" }).click();
    await openSession(page, "web-01");
    const colors = await page.evaluate(() => {
      const tab = getComputedStyle(document.querySelector(".dv-tab.dv-active-tab")!);
      const name = getComputedStyle(document.querySelector(".row .name")!);
      return { tab: tab.color, tabBg: tab.backgroundColor, tree: name.color };
    });
    expect(colors.tab).not.toBe(colors.tabBg);
    expect(colors.tree).toBe("rgb(26, 34, 51)"); // --fg claro
    await treeRow(page, "web-01").click({ button: "right" });
    expect(await bgOf(page, ".ctx-menu")).toBe("rgb(255, 255, 255)");
    await page.keyboard.press("Escape");
  });

  // ---- atalhos de teclado e busca no terminal ----
  const searchBar = (page: Page) => page.getByRole("search", { name: "Buscar no terminal" });
  const searchInput = (page: Page) => searchBar(page).getByRole("textbox", { name: "Buscar no terminal" });
  const focusTerminal = (page: Page) => page.locator(".xterm").last().click();
  const activeTab = (page: Page) => page.locator(".dv-tab.dv-active-tab");

  await scenario("Ctrl+Shift+F abre a busca no terminal; digitar conta os resultados; Enter e Shift+Enter navegam (busca)", async (page) => {
    await openSession(page, "web-01");
    await focusTerminal(page);
    await page.keyboard.press("Control+Shift+F");
    await expect(searchBar(page)).toBeVisible();
    await expect(searchInput(page)).toBeFocused();
    await page.keyboard.type("Alpine");
    await expect(searchBar(page)).toContainText("de 3"); // "Alpine" aparece 3 vezes na mensagem de boas-vindas
    const first = (await searchBar(page).locator(".search-count").textContent())!;
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await searchBar(page).locator(".search-count").textContent())!).not.toBe(first);
    await page.keyboard.press("Shift+Enter");
    await expect(searchBar(page).locator(".search-count")).toHaveText(first);
    await page.keyboard.press("Escape");
    await expect(searchBar(page)).toBeHidden();
    expect(await page.evaluate(() => !!document.activeElement?.closest(".xterm"))).toBe(true); // o foco volta ao terminal
  });

  await scenario("busca: maiúsculas, expressão regular, sem resultados e regex inválida sem quebrar (busca)", async (page) => {
    await openSession(page, "web-01");
    await focusTerminal(page);
    await page.keyboard.press("Control+Shift+F");
    await page.keyboard.type("alpine");
    await expect(searchBar(page)).toContainText("de 3"); // ignora maiúsculas por padrão
    await searchBar(page).getByRole("button", { name: "Diferenciar maiúsculas" }).click();
    await expect(searchBar(page)).toContainText("Sem resultados");
    await searchBar(page).getByRole("button", { name: "Diferenciar maiúsculas" }).click();
    await expect(searchBar(page)).toContainText("de 3");
    await searchBar(page).getByRole("button", { name: "Expressão regular" }).click();
    await searchInput(page).fill("Al.ine");
    await expect(searchBar(page)).toContainText("de 3");
    await searchInput(page).fill("(");
    await expect(searchBar(page)).toContainText("Sem resultados"); // regex inválida: não quebra
    await searchInput(page).fill("");
    await expect(searchBar(page).locator(".search-count")).toHaveText("");
    await searchBar(page).getByRole("button", { name: "Fechar busca" }).click();
    await expect(searchBar(page)).toBeHidden();
  });

  await scenario("a busca é do terminal ativo: com duas sessões abre só uma barra (busca)", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "web-02");
    await focusTerminal(page);
    await page.keyboard.press("Control+Shift+F");
    await expect(searchBar(page)).toHaveCount(1);
    await page.keyboard.type("web-02");
    await expect(searchBar(page)).toContainText(/\d de \d/);
  });

  await scenario("Ctrl+Tab e Ctrl+Shift+Tab alternam as abas em círculo (atalhos)", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "web-02");
    await openSession(page, "db-01");
    await focusTerminal(page);
    await expect(activeTab(page)).toContainText("db-01");
    await page.keyboard.press("Control+Tab");
    await expect(activeTab(page)).toContainText("web-01"); // volta ao começo
    await page.keyboard.press("Control+Tab");
    await expect(activeTab(page)).toContainText("web-02");
    await page.keyboard.press("Control+Shift+Tab");
    await expect(activeTab(page)).toContainText("web-01");
    await page.keyboard.press("Control+Shift+Tab");
    await expect(activeTab(page)).toContainText("db-01"); // e do começo para o fim
  });

  await scenario("Ctrl+Shift+D duplica a sessão e Ctrl+Shift+W fecha com a mesma confirmação (atalhos)", async (page) => {
    await openSession(page, "web-01");
    await focusTerminal(page);
    await page.keyboard.press("Control+Shift+D");
    await expect(tabs(page, "web-01")).toHaveCount(2);
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$"); // a cópia já conectou (só sessão conectada pede confirmação)
    await page.keyboard.press("Control+Shift+W");
    await expect(page.getByRole("alertdialog").getByRole("heading", { name: "Fechar a sessão?" })).toBeVisible();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(2);
    await page.keyboard.press("Control+Shift+W");
    await page.getByRole("button", { name: "Fechar sessão" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(1);
  });

  await scenario("Ctrl+Shift+L foca a busca da barra lateral, Ctrl+Shift+N cria conexão e Ctrl+, abre Preferências (atalhos)", async (page) => {
    await openSession(page, "web-01");
    await focusTerminal(page);
    await page.keyboard.press("Control+Shift+L");
    await expect(page.getByPlaceholder("Buscar ou conectar (user@host:porta)")).toBeFocused();
    await page.keyboard.press("Control+Shift+N");
    await expect(page.getByRole("heading", { name: "Nova conexão" })).toBeVisible();
    await page.getByRole("button", { name: "Cancelar" }).click();
    await focusTerminal(page);
    await page.keyboard.press("Control+,");
    await expect(page.getByRole("dialog", { name: "Preferências" })).toBeVisible();
    // Com a caixa aberta, o teclado é dela: o atalho não abre outra janela por cima.
    await page.keyboard.press("Control+Shift+N");
    await expect(page.getByRole("heading", { name: "Nova conexão" })).toHaveCount(0);
  });

  await scenario("as teclas dos programas de terminal não são tomadas: Ctrl+F, Ctrl+W, Ctrl+D e Ctrl+Tab sem Shift só abrem a busca com Shift (atalhos)", async (page) => {
    await openSession(page, "web-01");
    await focusTerminal(page);
    for (const k of ["Control+f", "Control+w", "Control+d", "Control+l", "Control+n"]) await page.keyboard.press(k);
    await expect(searchBar(page)).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(tabs(page, "web-01")).toHaveCount(1);
  });

  await scenario("Ctrl+Shift+C copia a seleção do terminal para a área de transferência (atalhos)", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm-rows > div").first().dblclick({ position: { x: 8, y: 6 } }); // seleciona a primeira palavra da linha
    await page.keyboard.press("Control+Shift+C");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __mock: { clipboard(): string } }).__mock.clipboard())).toBe("Welcome");
  });

  // ---- autenticação interativa / keyboard-interactive (2FA) ----
  const kbd = (page: Page, title: string) => page.getByRole("dialog", { name: title });
  const FIRST = "Autenticação adicional"; // rodada sem título: a senha
  const SECOND = "Verificação em duas etapas"; // rodada do código
  const sessionBar = (page: Page) => page.locator(".session-bar");

  await scenario("a conexão interativa pergunta a senha e depois o código; respostas certas conectam", async (page) => {
    await treeRow(page, "vpn-2fa").dblclick();
    const first = kbd(page, FIRST);
    await expect(first).toBeVisible();
    await expect(first).toContainText("203.0.113.20");
    await expect(first).toContainText("admin");
    await expect(first.getByLabel("Password")).toHaveAttribute("type", "password"); // senha oculta
    await first.getByLabel("Password").fill("senha-do-servidor");
    await first.getByRole("button", { name: "Enviar" }).click();

    const second = kbd(page, SECOND);
    await expect(second).toBeVisible();
    await expect(second).toContainText("Abra o aplicativo autenticador");
    await expect(second.getByLabel("Verification code")).toHaveAttribute("type", "text"); // código visível
    await second.getByLabel("Verification code").fill("123456");
    await page.keyboard.press("Enter");
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$");
    await expect(kbd(page, SECOND)).toHaveCount(0);
  }, { roots: [twoFactor()] });

  await scenario("com a senha guardada, só o código é perguntado", async (page) => {
    await treeRow(page, "vpn-2fa").dblclick();
    await expect(kbd(page, SECOND)).toBeVisible();
    await expect(kbd(page, FIRST)).toHaveCount(0); // a senha respondeu sozinha
    await kbd(page, SECOND).getByLabel("Verification code").fill("123456");
    await kbd(page, SECOND).getByRole("button", { name: "Enviar" }).click();
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$");
  }, { roots: [twoFactor({ secret_ref: "vpn-2fa" })], secrets: { "vpn-2fa": "senha-do-servidor" } });

  await scenario("código errado: sessão falha com a mensagem e Reconectar pergunta de novo", async (page) => {
    await treeRow(page, "vpn-2fa").dblclick();
    await kbd(page, SECOND).getByLabel("Verification code").fill("000000");
    await kbd(page, SECOND).getByRole("button", { name: "Enviar" }).click();
    await expect(sessionBar(page)).toContainText("autenticação recusada");
    await sessionBar(page).getByRole("button", { name: "Tentar de novo" }).click();
    await expect(kbd(page, SECOND)).toBeVisible(); // pergunta de novo
    await kbd(page, SECOND).getByLabel("Verification code").fill("123456");
    await kbd(page, SECOND).getByRole("button", { name: "Enviar" }).click();
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$");
  }, { roots: [twoFactor({ secret_ref: "vpn-2fa" })], secrets: { "vpn-2fa": "senha-do-servidor" } });

  await scenario("cancelar a pergunta não reconecta sozinho, mesmo com a reconexão automática ligada", async (page) => {
    await treeRow(page, "vpn-2fa").dblclick();
    await kbd(page, FIRST).getByRole("button", { name: "Cancelar" }).click();
    await expect(sessionBar(page)).toContainText("autenticação cancelada");
    await page.waitForTimeout(3500); // além do 1º intervalo de reconexão (1 s) e do 2º (2 s)
    await expect(kbd(page, FIRST)).toHaveCount(0); // nenhuma pergunta nova
    await expect(sessionBar(page)).toContainText("autenticação cancelada");
  }, { roots: [twoFactor({ auto_reconnect: true })] });

  await scenario("Esc também cancela a pergunta", async (page) => {
    await treeRow(page, "vpn-2fa").dblclick();
    await expect(kbd(page, FIRST)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(kbd(page, FIRST)).toHaveCount(0);
    await expect(sessionBar(page)).toContainText("autenticação cancelada");
  }, { roots: [twoFactor()] });

  await scenario("fechar a aba com a pergunta aberta fecha a pergunta junto", async (page) => {
    await treeRow(page, "vpn-2fa").dblclick();
    await expect(kbd(page, FIRST)).toBeVisible();
    // A caixa cobre a tela; o atalho de fechar a aba é ignorado com diálogo aberto, então use a aba por trás do diálogo.
    await page.keyboard.press("Escape");
    await expect(kbd(page, FIRST)).toHaveCount(0);
    await tabs(page, "vpn-2fa").first().getByRole("button", { name: /^Fechar/ }).click();
    await expect(tabs(page, "vpn-2fa")).toHaveCount(0);
  }, { roots: [twoFactor()] });

  await scenario("Testar pergunta, só autentica e informa o resultado (ou o cancelamento)", async (page) => {
    await treeRow(page, "vpn-2fa").hover();
    await treeRow(page, "vpn-2fa").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Testar (só autentica)", exact: true }).click();
    await expect(kbd(page, SECOND)).toBeVisible();
    await kbd(page, SECOND).getByLabel("Verification code").fill("123456");
    await kbd(page, SECOND).getByRole("button", { name: "Enviar" }).click();
    await expect(statusText(page)).toContainText("vpn-2fa: autenticação OK");
    await expect(page.locator(".dv-tab")).toHaveCount(0); // nenhum terminal foi aberto

    await treeRow(page, "vpn-2fa").hover();
    await treeRow(page, "vpn-2fa").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Testar (só autentica)", exact: true }).click();
    await kbd(page, SECOND).getByRole("button", { name: "Cancelar" }).click();
    await expect(statusText(page)).toContainText("vpn-2fa: autenticação cancelada");
  }, { roots: [twoFactor({ secret_ref: "vpn-2fa" })], secrets: { "vpn-2fa": "senha-do-servidor" } });

  await scenario("editar a conexão: escolher Interativa grava e volta marcada; a senha é opcional", async (page) => {
    await treeRow(page, "bastiao").hover();
    await treeRow(page, "bastiao").getByTitle("Editar").click();
    const dlg = page.locator(".modal").first();
    await dlg.getByRole("tab", { name: "Acesso" }).click();
    await dlg.getByRole("button", { name: "Interativa" }).click();
    await expect(dlg).toContainText("O servidor pergunta");
    await expect(dlg.getByLabel("Senha (opcional)")).toBeVisible();
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (find((await disk(page)).roots, (n) => n.id === "bastiao") as { interactive?: boolean } | undefined)?.interactive).toBe(true);
    await treeRow(page, "bastiao").hover();
    await treeRow(page, "bastiao").getByTitle("Editar").click();
    await page.locator(".modal").first().getByRole("tab", { name: "Acesso" }).click();
    await expect(page.locator(".modal").first().getByRole("button", { name: "Interativa" })).toHaveClass(/on/);
  });

  await scenario("padrões da pasta aceitam autenticação interativa", async (page) => {
    await treeRow(page, "Homologação").hover();
    await treeRow(page, "Homologação").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar", exact: true }).click();
    const dlg = page.locator(".modal").first();
    await dlg.getByRole("checkbox", { name: "Autenticação" }).check();
    await dlg.locator(".seg").getByRole("button", { name: "Interativa" }).click();
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (find((await disk(page)).roots, (n) => n.id === "hml") as { defaults?: { auth?: { method?: string } } } | undefined)?.defaults?.auth?.method).toBe("interactive");
  });

  // ---- cofre do sistema: lembrar a senha mestra ----
  const unlockDialog = (page: Page) => page.getByRole("heading", { name: "Desbloquear cofre" });
  const remembered = async (page: Page) => (await page.evaluate(() => JSON.parse(sessionStorage.getItem("__mock_state__") ?? "{}").vault?.remembered)) as string | undefined;
  const unlockWith = async (page: Page, remember: boolean) => {
    await page.getByPlaceholder("Senha", { exact: true }).fill(VAULT_PASSWORD);
    if (remember) await page.getByLabel("Lembrar neste computador (cofre do sistema)").check();
    await page.getByRole("button", { name: "Desbloquear" }).click();
    await expect(page.locator(".vault")).toContainText("Aberto");
  };

  await scenario("a caixa Lembrar fica desmarcada por padrão e sem ela nada é guardado", async (page) => {
    // `open()` já parou no diálogo? Não: `ready` desbloqueou. Recarrega para ver o diálogo de novo.
    await page.reload();
    await expect(unlockDialog(page)).toBeVisible();
    await expect(page.getByLabel("Lembrar neste computador (cofre do sistema)")).not.toBeChecked();
    await unlockWith(page, false);
    expect(await remembered(page)).toBeUndefined();
    await page.reload();
    await expect(unlockDialog(page)).toBeVisible(); // continua pedindo a senha
  });

  await scenario("lembrar a senha: o cofre abre sozinho ao reiniciar (sem diálogo)", async (page) => {
    await page.reload();
    await unlockWith(page, true);
    await expect(page.locator(".status .text")).toContainText("guardada neste computador");
    expect(await remembered(page)).toBe(VAULT_PASSWORD);
    await page.reload();
    await expect(page.locator(".vault")).toContainText("Aberto"); // abriu sozinho
    await expect(unlockDialog(page)).toHaveCount(0);
    await expect(treeRow(page, "web-01")).toBeVisible();
    // E as conexões com senha funcionam sem digitar nada.
    await openSession(page, "web-01");
  });

  await scenario("Preferências mostra o estado e Esquecer volta a pedir a senha", async (page) => {
    await page.reload();
    await page.getByRole("button", { name: "Preferências" }).waitFor({ state: "attached" });
    await expect(unlockDialog(page)).toBeVisible();
    await unlockWith(page, false);
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Segurança" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    await expect(prefs).toContainText("Lembrar neste computador"); // dica: ainda não está guardada
    await expect(prefs.getByRole("button", { name: "Esquecer a senha guardada" })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.reload();
    await unlockWith(page, true);
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Segurança" }).click();
    await expect(prefs).toContainText("cofre do sistema");
    await prefs.getByRole("button", { name: "Esquecer a senha guardada" }).click();
    await expect.poll(() => remembered(page)).toBeUndefined();
    await expect(prefs.getByRole("button", { name: "Esquecer a senha guardada" })).toHaveCount(0);
    await expect(page.locator(".vault")).toContainText("Aberto"); // o cofre desta sessão continua aberto
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(unlockDialog(page)).toBeVisible(); // na próxima vez, pede
  });

  await scenario("senha lembrada que não serve mais é esquecida, com aviso, e o app pede a senha", async (page) => {
    await page.reload();
    await unlockWith(page, true);
    // A senha mestra "mudou" no disco: a lembrada deixa de abrir o cofre.
    await page.evaluate(() => {
      const st = JSON.parse(sessionStorage.getItem("__mock_state__")!);
      st.vault.remembered = "senha-antiga";
      sessionStorage.setItem("__mock_state__", JSON.stringify(st));
    });
    await page.reload();
    await expect(page.locator(".status .text")).toContainText("não abre mais o cofre");
    await expect(unlockDialog(page)).toBeVisible();
    expect(await remembered(page)).toBeUndefined();
  });

  await scenario("cofre do sistema indisponível: avisa, mas o cofre abre normalmente", async (page) => {
    await page.reload();
    await unlockWith(page, true);
    await expect(page.locator(".status .text")).toContainText("não foi possível lembrar a senha");
    await expect(page.locator(".status .text")).toContainText("Secret Service indisponível");
    expect(await remembered(page)).toBeUndefined();
    await expect(treeRow(page, "web-01")).toBeVisible();
  }, { keyringFails: "Secret Service indisponível" });

  // ---- importar do ~/.ssh/config ----
  const importBtn = (page: Page) => page.getByRole("button", { name: "Importar do ~/.ssh/config" });
  const importDialog = (page: Page) => page.getByRole("dialog", { name: "Importar do ~/.ssh/config" });

  await scenario("importar o ~/.ssh/config: prévia com avisos, sem pedir senha mestra, e grava a pasta com as conexões", async (page) => {
    await importBtn(page).click();
    await answerPicker(page, "/home/usuario/.ssh/config");
    const dlg = importDialog(page);
    await expect(dlg).toBeVisible();
    await expect(page.getByRole("heading", { name: "Senha mestra do mRemoteNG" })).toHaveCount(0); // ssh_config não tem senhas
    await expect(dlg).toContainText("3 hosts (viram conexões)");
    await expect(dlg).toContainText("3 conexões novas");
    await expect(dlg).toContainText("3 avisos para revisar");
    await expect(dlg).toContainText("ProxyCommand não é suportado");
    await expect(dlg).toContainText("Match host *.corp user root");
    await dlg.getByRole("button", { name: "Importar", exact: true }).click();
    await expect(dlg).toHaveCount(0);
    await expect(treeRow(page, "~/.ssh/config")).toBeVisible();
    await expect(treeRow(page, "bastion")).toBeVisible();
    await expect(treeRow(page, "app-prod")).toBeVisible();
    await expect(statusText(page)).toContainText("Importação: 3 conexões novas e 1 pasta");
    const { roots } = await disk(page);
    const app = find(roots, (n) => n.id === "sshconfig:app-prod") as { jump_host?: string } | undefined;
    expect(app?.jump_host).toBe("sshconfig:bastion"); // ProxyJump virou jump host
    const staging = find(roots, (n) => n.id === "sshconfig:staging") as { interactive?: boolean } | undefined;
    expect(staging?.interactive).toBe(true); // sem IdentityFile: autenticação interativa
  });

  await scenario("reimportar o ~/.ssh/config não duplica: 'nada a importar'", async (page) => {
    await importBtn(page).click();
    await answerPicker(page, "/home/usuario/.ssh/config");
    await importDialog(page).getByRole("button", { name: "Importar", exact: true }).click();
    await expect(treeRow(page, "bastion")).toBeVisible();
    await importBtn(page).click();
    await answerPicker(page, "/home/usuario/.ssh/config");
    const dlg = importDialog(page);
    await expect(dlg).toContainText("Nada a importar");
    await expect(dlg.getByRole("button", { name: "Importar", exact: true })).toBeDisabled();
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.locator('[role="treeitem"]', { hasText: "bastion" })).toHaveCount(1);
  });

  await scenario("cancelar a prévia do ~/.ssh/config não muda nada", async (page) => {
    const before = JSON.stringify((await disk(page)).roots);
    await importBtn(page).click();
    await answerPicker(page, "/home/usuario/.ssh/config");
    await importDialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(importDialog(page)).toHaveCount(0);
    expect(JSON.stringify((await disk(page)).roots)).toBe(before);
  });

  // ---- menu de contexto do terminal ----
  const mockClip = (page: Page) => page.evaluate(() => (window as unknown as { __mock: { clipboard(): string } }).__mock.clipboard());
  const termMenu = async (page: Page) => {
    await page.locator(".xterm-rows").last().click({ button: "right", position: { x: 30, y: 8 } });
    await expect(page.getByRole("menu")).toBeVisible();
  };

  await scenario("botão direito no terminal abre o menu do app (e não o do navegador)", async (page) => {
    await openSession(page, "web-01");
    await termMenu(page);
    await expect(page.getByRole("menuitem")).toHaveText(["Copiar", "Colar", "Selecionar tudo", "Buscar no terminal (Ctrl+Shift+F)", "Duplicar sessão", "Túneis desta sessão…", "Abrir arquivos desta conexão", "Abrir arquivos na pasta atual do terminal", "Fechar aba"]);
    await expect(page.getByRole("menuitem", { name: "Copiar" })).toBeDisabled(); // sem seleção
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
  });

  await scenario("terminal: Copiar leva a seleção para a área de transferência e Colar escreve na sessão", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm-rows > div").first().dblclick({ position: { x: 8, y: 6 } }); // seleciona "Welcome"
    await termMenu(page);
    await expect(page.getByRole("menuitem", { name: "Copiar" })).toBeEnabled();
    await page.getByRole("menuitem", { name: "Copiar" }).click();
    await expect.poll(() => mockClip(page)).toBe("Welcome");

    await page.evaluate(() => (window as unknown as { __mock: { setClipboard(t: string): void } }).__mock.setClipboard("whoami"));
    await termMenu(page);
    await page.getByRole("menuitem", { name: "Colar" }).click();
    await expect(page.locator(".xterm-rows").last()).toContainText("whoami"); // o texto colado chegou à sessão
    await page.keyboard.press("Enter");
    await expect(page.locator(".xterm-rows").last()).toContainText("deploy");
  });

  await scenario("terminal: Selecionar tudo, Buscar, Duplicar sessão e Fechar aba pelo menu", async (page) => {
    await openSession(page, "web-01");
    await termMenu(page);
    await page.getByRole("menuitem", { name: "Selecionar tudo" }).click();
    await termMenu(page);
    await expect(page.getByRole("menuitem", { name: "Copiar" })).toBeEnabled(); // há seleção
    await page.getByRole("menuitem", { name: /^Buscar no terminal/ }).click();
    await expect(page.getByRole("search", { name: "Buscar no terminal" })).toBeVisible();
    await page.keyboard.press("Escape");

    await termMenu(page);
    await page.getByRole("menuitem", { name: "Duplicar sessão" }).click();
    await expect(tabs(page, "web-01")).toHaveCount(2);
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$");
    await termMenu(page);
    await page.getByRole("menuitem", { name: "Fechar aba" }).click();
    await expect(page.getByRole("alertdialog").getByRole("heading", { name: "Fechar a sessão?" })).toBeVisible();
  });

  // ---- exportar e importar conexões (arquivo do próprio app) ----

  await scenario("exportar todas as conexões grava um arquivo sem senhas e avisa", async (page) => {
    await page.getByRole("button", { name: "Exportar conexões" }).click();
    await answerPicker(page, "/home/usuario/conexoes.json");
    await expect(statusText(page)).toContainText("Exportado: 6 conexões em 2 pastas, sem senhas");
    const raw = await page.evaluate(() => (window as unknown as { __mock: { exported(p: string): string } }).__mock.exported("/home/usuario/conexoes.json"));
    const file = JSON.parse(raw) as { format: string; version: number; roots: N[] };
    expect(file.format).toBe("ssh-remote-connections");
    expect(file.version).toBe(1);
    expect(find(file.roots, (n) => n.name === "db-01")).toBeTruthy();
    // Nenhuma referência de senha no arquivo (o cofre tinha senhas de várias conexões).
    const refs: unknown[] = [];
    const walkRefs = (ns: N[]) => ns.forEach((n) => { if (n.secret_ref) refs.push(n.secret_ref); if (n.children) walkRefs(n.children); });
    walkRefs(file.roots);
    expect(refs).toEqual([]);
    expect(raw).not.toContain("s3nha");
  });

  await scenario("exportar só uma pasta, pelo menu de contexto", async (page) => {
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Exportar…" }).click();
    await answerPicker(page, "/home/usuario/producao.json");
    await expect(statusText(page)).toContainText("Exportado: 3 conexões em 1 pasta, sem senhas");
    const raw = await page.evaluate(() => (window as unknown as { __mock: { exported(p: string): string } }).__mock.exported("/home/usuario/producao.json"));
    const file = JSON.parse(raw) as { roots: N[] };
    expect(file.roots.map((n) => n.name)).toEqual(["Produção"]);
  });

  await scenario("ida e volta: excluir, importar o arquivo exportado e a conexão volta (sem a senha)", async (page) => {
    await page.getByRole("button", { name: "Exportar conexões" }).click();
    await answerPicker(page, "/home/usuario/conexoes.json");
    await expect(statusText(page)).toContainText("Exportado");
    // Exclui a conexão `bastiao` (que tem senha no cofre).
    await treeRow(page, "bastiao").hover();
    await treeRow(page, "bastiao").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Excluir", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Excluir" }).click();
    await expect(treeRow(page, "bastiao")).toBeHidden();
    // Importa o arquivo (o botão de importar aceita .json e vai direto à prévia, sem senha mestra).
    await page.getByRole("button", { name: "Importar do mRemoteNG" }).click().catch(async () => { await page.getByTitle("Importar do mRemoteNG").click(); });
    await answerPicker(page, "/home/usuario/conexoes.json");
    const dlg = page.getByRole("dialog", { name: "Importar conexões do SSH Remote" });
    await expect(dlg).toBeVisible();
    await expect(page.getByRole("heading", { name: "Senha mestra do mRemoteNG" })).toHaveCount(0);
    await expect(dlg).toContainText("As senhas não vêm no arquivo");
    await expect(dlg).toContainText("1 conexão nova");
    await dlg.getByRole("button", { name: "Importar", exact: true }).click();
    await expect(treeRow(page, "bastiao")).toBeVisible();
    const back = find((await disk(page)).roots, (n) => n.id === "bastiao");
    expect(back?.secret_ref ?? null).toBeNull(); // a senha não voltou: é preciso informá-la de novo
    expect(await page.locator('[role="treeitem"]', { hasText: "db-01" }).count()).toBe(1); // nada duplicou
  });

  await scenario("importar um .json que não é uma exportação do SSH Remote falha com mensagem clara", async (page) => {
    await page.evaluate(() => (window as unknown as { __mock: { setExport(p: string, t: string): void } }).__mock.setExport("/home/usuario/outro.json", '{"qualquer":"coisa"}'));
    await page.getByTitle("Importar do mRemoteNG").click();
    await answerPicker(page, "/home/usuario/outro.json");
    await expect(page.getByRole("heading", { name: "Senha mestra do mRemoteNG" })).toHaveCount(0);
    await expect(statusText(page)).toContainText("Não foi possível importar: este arquivo não é uma exportação do SSH Remote");
  });

  // ---- transmitir a digitação para várias sessões ----
  const bcDialog = (page: Page) => page.getByRole("dialog", { name: "Transmitir digitação" });
  const banner = (page: Page) => page.locator(".broadcast-banner");
  const paneOf = (page: Page, name: string) => page.locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: name }) });
  const paneText = (page: Page, name: string) => paneOf(page, name).locator(".xterm-rows");
  /** Abre as três conexões de Produção lado a lado (grade) e espera todas conectarem. */
  async function openGrid(page: Page) {
    await treeRow(page, "Produção").hover();
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Abrir todas", exact: true }).click();
    for (const n of ["web-01", "web-02", "db-01"]) await expect(paneText(page, n)).toContainText(":~$");
  }
  const startBroadcast = async (page: Page, uncheck: string[] = []) => {
    await page.keyboard.press("Control+Shift+B");
    await expect(bcDialog(page)).toBeVisible();
    for (const n of uncheck) await bcDialog(page).getByRole("checkbox", { name: n }).uncheck();
    await bcDialog(page).getByRole("button", { name: /^Iniciar transmissão/ }).click();
  };
  const typeIn = async (page: Page, name: string, text: string) => {
    await paneOf(page, name).locator(".xterm").click();
    await page.keyboard.type(text, { delay: 10 });
    await page.keyboard.press("Enter");
  };

  await scenario("transmitir: o que se digita numa sessão marcada chega às outras marcadas, e só a elas", async (page) => {
    await openGrid(page);
    await page.keyboard.press("Control+Shift+B");
    const dlg = bcDialog(page);
    await expect(dlg).toBeVisible();
    await expect(dlg).toContainText("inclusive senhas e comandos destrutivos");
    await expect(dlg.getByRole("checkbox")).toHaveCount(3);
    await expect(dlg.getByRole("button", { name: "Iniciar transmissão (3)" })).toBeEnabled(); // todas as conectadas já marcadas
    await dlg.getByRole("checkbox", { name: "db-01" }).uncheck();
    await expect(dlg.getByRole("button", { name: "Iniciar transmissão (2)" })).toBeVisible();
    await dlg.getByRole("button", { name: "Iniciar transmissão (2)" }).click();

    await expect(banner(page)).toContainText("Transmitindo a digitação para 2 sessões");
    await expect(page.locator(".dv-tab", { hasText: "web-01" }).locator(".tab-bcast")).toHaveCount(1);
    await expect(page.locator(".dv-tab", { hasText: "web-02" }).locator(".tab-bcast")).toHaveCount(1);
    await expect(page.locator(".dv-tab", { hasText: "db-01" }).locator(".tab-bcast")).toHaveCount(0);

    await typeIn(page, "web-01", "whoami");
    await expect(paneText(page, "web-01")).toContainText("deploy");
    await expect(paneText(page, "web-02")).toContainText("whoami"); // chegou à outra sessão marcada
    await expect(paneText(page, "web-02")).toContainText("deploy");
    await expect(paneText(page, "db-01")).not.toContainText("whoami"); // a desmarcada não foi tocada
  });

  await scenario("uma sessão fora da transmissão não transmite para ninguém", async (page) => {
    await openGrid(page);
    await startBroadcast(page, ["db-01"]);
    await typeIn(page, "db-01", "hostname");
    await expect(paneText(page, "db-01")).toContainText("db-01");
    await expect(paneText(page, "web-01")).not.toContainText("hostname");
    await expect(paneText(page, "web-02")).not.toContainText("hostname");
  });

  await scenario("Parar (pela faixa) encerra a transmissão e a digitação volta a ser só da sessão", async (page) => {
    await openGrid(page);
    await startBroadcast(page);
    await expect(banner(page)).toContainText("3 sessões");
    await expect(page.getByRole("button", { name: "Transmitir digitação" }).first()).toHaveAttribute("aria-pressed", "true");
    await banner(page).getByRole("button", { name: "Parar" }).click();
    await expect(banner(page)).toHaveCount(0);
    await expect(statusText(page)).toContainText("Transmissão de digitação encerrada");
    await expect(page.locator(".tab-bcast")).toHaveCount(0);
    await typeIn(page, "web-01", "uptime");
    await expect(paneText(page, "web-01")).toContainText("load average");
    await expect(paneText(page, "web-02")).not.toContainText("uptime");
  });

  await scenario("fechar uma sessão tira da transmissão; sobrando uma só, ela acaba", async (page) => {
    await openGrid(page);
    await startBroadcast(page, ["db-01"]); // web-01 e web-02
    await expect(banner(page)).toContainText("2 sessões");
    await page.locator(".dv-tab", { hasText: "web-02" }).first().click({ button: "middle" });
    await page.getByRole("alertdialog").getByRole("button", { name: "Fechar sessão" }).click();
    await expect(banner(page)).toHaveCount(0); // restou só web-01: a transmissão acabou
    await expect(page.locator(".tab-bcast")).toHaveCount(0);
  });

  await scenario("a janela exige ao menos duas sessões marcadas e só deixa marcar sessões conectadas", async (page) => {
    await openGrid(page);
    await page.keyboard.press("Control+Shift+B");
    const dlg = bcDialog(page);
    for (const n of ["web-02", "db-01"]) await dlg.getByRole("checkbox", { name: n }).uncheck();
    await expect(dlg.getByRole("button", { name: "Iniciar transmissão (1)" })).toBeDisabled();
    await dlg.getByRole("button", { name: "Marcar todas" }).click();
    await expect(dlg.getByRole("button", { name: "Iniciar transmissão (3)" })).toBeEnabled();
    await dlg.getByRole("button", { name: "Limpar" }).click();
    await expect(dlg.getByRole("button", { name: "Iniciar transmissão (0)" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    await expect(banner(page)).toHaveCount(0); // nada começou
  });

  await scenario("colar também é transmitido, e o botão do cabeçalho abre a janela", async (page) => {
    await openGrid(page);
    await paneOf(page, "web-01").getByRole("button", { name: "Transmitir digitação" }).click();
    await expect(bcDialog(page)).toBeVisible();
    await bcDialog(page).getByRole("button", { name: /^Iniciar transmissão/ }).click();
    await page.evaluate(() => (window as unknown as { __mock: { setClipboard(t: string): void } }).__mock.setClipboard("echo ola"));
    await paneOf(page, "web-01").locator(".xterm-rows").click({ button: "right", position: { x: 30, y: 8 } });
    await page.getByRole("menuitem", { name: "Colar" }).click();
    for (const n of ["web-01", "web-02", "db-01"]) await expect(paneText(page, n)).toContainText("echo ola");
  });

  // ---- snippets (comandos salvos) ----
  const palette = (page: Page) => page.getByRole("dialog", { name: "Snippets" });
  const snip = (name: string, command: string, run = true) => ({ id: `s-${name}`, name, command, run });
  const savedSnippets = async (page: Page) => (await page.evaluate(() => JSON.parse(sessionStorage.getItem("__mock_state__") ?? "{}").snippets ?? [])) as { name: string; command: string; run: boolean }[];
  const termLines = (page: Page) => page.locator(".xterm-rows").last().evaluate((el) => [...el.children].map((r) => (r.textContent ?? "").replace(/\u00a0/g, " ").trimEnd()));
  const openPalette = async (page: Page) => { await page.keyboard.press("Control+Shift+P"); await expect(palette(page)).toBeVisible(); };

  await scenario("paleta vazia: criar o primeiro snippet valida nome e comando e grava no disco", async (page) => {
    await page.keyboard.press("Control+Shift+P");
    await expect(palette(page)).toContainText("Nenhum snippet ainda");
    await palette(page).getByRole("button", { name: "Criar o primeiro" }).click();
    const form = page.getByRole("dialog", { name: "Novo snippet" });
    await form.getByRole("button", { name: "Salvar" }).click();
    await expect(form).toContainText("Dê um nome ao snippet");
    await form.getByLabel("Nome").fill("Uptime");
    await form.getByRole("button", { name: "Salvar" }).click();
    await expect(form).toContainText("Escreva o comando");
    await form.getByLabel("Comando").fill("uptime");
    await form.getByRole("button", { name: "Salvar" }).click();
    await expect(palette(page)).toContainText("Uptime");
    expect(await savedSnippets(page)).toEqual([expect.objectContaining({ name: "Uptime", command: "uptime", run: true })]);
    await page.reload();
    await ready(page);
    await openPalette(page);
    await expect(palette(page)).toContainText("Uptime"); // sobreviveu a reiniciar
  });

  await scenario("filtrar, Enter envia e executa na sessão ativa; Esc devolve o foco ao terminal", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click();
    await openPalette(page);
    await page.keyboard.type("upt");
    await expect(palette(page).getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(palette(page)).toHaveCount(0);
    await expect(page.locator(".xterm-rows").last()).toContainText("load average"); // uptime executou
    await expect(statusText(page)).toContainText("“Uptime” enviado e executado");
    const focusInTerminal = () => page.evaluate(() => !!document.activeElement?.closest(".xterm"));
    await expect.poll(focusInTerminal).toBe(true); // o foco volta num quadro de animação, não na hora
    await openPalette(page);
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect.poll(focusInTerminal).toBe(true);
  }, { snippets: [snip("Uptime", "uptime"), snip("Listar", "ls", false)] });

  await scenario("snippet sem Enter só cola no prompt: nada executa até você apertar Enter", async (page) => {
    await openSession(page, "web-01");
    await openPalette(page);
    await page.keyboard.type("listar");
    await page.keyboard.press("Enter");
    await expect(statusText(page)).toContainText("colado no prompt");
    await expect(page.locator(".xterm-rows").last()).toContainText("web-01:~$ ls");
    await expect(page.locator(".xterm-rows").last()).not.toContainText("backup.tar.gz"); // não executou
    await page.keyboard.press("Enter");
    await expect(page.locator(".xterm-rows").last()).toContainText("backup.tar.gz"); // agora sim
  }, { snippets: [snip("Uptime", "uptime"), snip("Listar", "ls", false)] });

  await scenario("setas escolhem outro item e comandos de várias linhas rodam em sequência", async (page) => {
    await openSession(page, "web-01");
    await openPalette(page);
    await expect(palette(page).getByRole("option").first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowDown");
    await expect(palette(page).getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await termLines(page)).filter((l) => l === "um" || l === "dois")).toEqual(["um", "dois"]);
  }, { snippets: [snip("Primeiro", "uptime"), snip("Dois ecos", "echo um\necho dois")] });

  await scenario("sem sessão aberta a paleta avisa em vez de enviar para o nada", async (page) => {
    await openPalette(page);
    await expect(palette(page)).toContainText("Abra uma sessão para enviar");
    await page.keyboard.press("Enter");
    await expect(statusText(page)).toContainText("Abra uma sessão conectada para enviar o snippet");
    await expect(palette(page)).toHaveCount(0);
  }, { snippets: [snip("Uptime", "uptime")] });

  await scenario("editar e excluir pela paleta persistem", async (page) => {
    await openPalette(page);
    await palette(page).getByRole("button", { name: "Editar Uptime" }).click();
    const form = page.getByRole("dialog", { name: "Editar snippet" });
    await form.getByLabel("Nome").fill("Tempo ligado");
    await page.keyboard.press("Escape"); // Esc volta à lista sem fechar tudo e sem salvar
    await expect(palette(page)).toBeVisible();
    await expect(palette(page)).toContainText("Uptime");
    await palette(page).getByRole("button", { name: "Editar Uptime" }).click();
    await page.getByRole("dialog", { name: "Editar snippet" }).getByLabel("Nome").fill("Tempo ligado");
    await page.getByRole("dialog", { name: "Editar snippet" }).getByRole("button", { name: "Salvar" }).click();
    await expect(palette(page)).toContainText("Tempo ligado");
    expect((await savedSnippets(page)).map((s) => s.name)).toEqual(["Tempo ligado", "Listar"]);
    await palette(page).getByRole("option", { name: /Listar/ }).hover(); // as ações aparecem com o mouse sobre a linha
    await palette(page).getByRole("button", { name: "Excluir Listar" }).click();
    await expect(palette(page)).not.toContainText("Listar");
    expect((await savedSnippets(page)).map((s) => s.name)).toEqual(["Tempo ligado"]);
  }, { snippets: [snip("Uptime", "uptime"), snip("Listar", "ls")] });

  await scenario("o snippet vai também às outras sessões quando há transmissão ligada", async (page) => {
    await openGrid(page);
    await startBroadcast(page, ["db-01"]);
    await paneOf(page, "web-01").locator(".xterm").click();
    await openPalette(page);
    await page.keyboard.press("Enter");
    await expect(paneText(page, "web-01")).toContainText("load average");
    await expect(paneText(page, "web-02")).toContainText("load average");
    await expect(paneText(page, "db-01")).not.toContainText("load average");
  }, { snippets: [snip("Uptime", "uptime")] });

  await scenario("a paleta do menu do painel: o botão de snippets abre a mesma janela", async (page) => {
    await openSession(page, "web-01");
    await page.getByRole("button", { name: "Snippets" }).first().click();
    await expect(palette(page)).toBeVisible();
  });

  // ---- preferência "Mouse no terminal" (U15) ----
  const setMouse = async (page: Page, label: string) => {
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Terminal" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    await prefs.getByRole("radio", { name: new RegExp(label) }).check();
    await page.keyboard.press("Escape");
    await expect(prefs).toHaveCount(0);
  };
  const clip = (page: Page) => page.evaluate(() => (window as unknown as { __mock: { clipboard(): string } }).__mock.clipboard());
  const setClip = (page: Page, t: string) => page.evaluate((v) => (window as unknown as { __mock: { setClipboard(t: string): void } }).__mock.setClipboard(v), t);
  const selectFirstWord = (page: Page) => page.locator(".xterm-rows > div").first().dblclick({ position: { x: 8, y: 6 } }); // "Welcome"
  const rightClick = (page: Page, shift = false) =>
    page.locator(".xterm-rows").last().click({ button: "right", position: { x: 30, y: 8 }, modifiers: shift ? ["Shift"] : [] });
  const lastLine = async (page: Page) => (await termLines(page)).filter((l) => l.includes("web-01:~$")).at(-1) ?? "";

  await scenario("mouse: o padrão é o menu e a preferência persiste e vale na hora", async (page) => {
    await openSession(page, "web-01");
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Terminal" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    await expect(prefs.getByRole("radio", { name: /^Menu/ })).toBeChecked(); // padrão: o comportamento de sempre
    await expect(prefs).toContainText("Shift + botão direito");
    await prefs.getByRole("radio", { name: /PuTTY/ }).check();
    await expect.poll(async () => (await disk(page)).settings?.terminal_mouse).toBe("putty");
    await page.keyboard.press("Escape");
    await rightClick(page); // agora o botão direito não abre o menu
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.reload();
    await ready(page);
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Terminal" }).click();
    await expect(page.getByRole("dialog", { name: "Preferências" }).getByRole("radio", { name: /PuTTY/ })).toBeChecked();
  });

  await scenario("mouse (mRemoteNG/PuTTY): selecionar já copia e o botão direito cola", async (page) => {
    await openSession(page, "web-01");
    await setMouse(page, "PuTTY");
    await selectFirstWord(page);
    await expect.poll(() => clip(page)).toBe("Welcome"); // copiou ao selecionar, sem menu nem atalho
    await setClip(page, "echo ola");
    await rightClick(page);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect.poll(() => lastLine(page)).toContain("echo ola"); // o botão direito colou no prompt
    await page.keyboard.press("Enter");
    await expect(page.locator(".xterm-rows").last()).toContainText("ola");
  });

  await scenario("mouse (mRemoteNG/PuTTY): sem selecionar nada a área de transferência não é tocada", async (page) => {
    await openSession(page, "web-01");
    await setMouse(page, "PuTTY");
    await setClip(page, "intacto");
    await page.locator(".xterm").last().click(); // um clique simples não seleciona
    await page.waitForTimeout(200);
    expect(await clip(page)).toBe("intacto");
  });

  await scenario("mouse (Windows Terminal): copia com seleção (e a limpa); sem seleção, cola", async (page) => {
    await openSession(page, "web-01");
    await setMouse(page, "Windows Terminal");
    await selectFirstWord(page);
    expect(await clip(page)).not.toBe("Welcome"); // selecionar sozinho não copia neste modo
    await rightClick(page); // com seleção: copia
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect.poll(() => clip(page)).toBe("Welcome");
    expect(await page.evaluate(() => (document.querySelector(".xterm-rows")?.textContent ?? "").length > 0)).toBe(true);
    await rightClick(page); // a seleção foi limpa: agora cola o que acabou de copiar
    await expect.poll(() => lastLine(page)).toContain("Welcome");
  });

  await scenario("mouse (Windows Terminal): sem seleção o botão direito cola o que já estava na área de transferência", async (page) => {
    await openSession(page, "web-01");
    await setMouse(page, "Windows Terminal");
    await setClip(page, "pwd");
    await rightClick(page);
    await expect.poll(() => lastLine(page)).toContain("pwd");
  });

  await scenario("mouse: Shift + botão direito abre o menu completo nos três modos", async (page) => {
    await openSession(page, "web-01");
    for (const label of ["PuTTY", "Windows Terminal", "Menu"]) {
      await setMouse(page, label);
      await rightClick(page, true);
      await expect(page.getByRole("menu")).toBeVisible();
      await expect(page.getByRole("menuitem")).toHaveText(["Copiar", "Colar", "Selecionar tudo", "Buscar no terminal (Ctrl+Shift+F)", "Duplicar sessão", "Túneis desta sessão…", "Abrir arquivos desta conexão", "Abrir arquivos na pasta atual do terminal", "Fechar aba"]);
      await page.keyboard.press("Escape");
    }
  });

  await scenario("mouse: o modo Menu continua abrindo o menu com o botão direito (comportamento de sempre)", async (page) => {
    await openSession(page, "web-01");
    await rightClick(page);
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  // ---- mouse por conexão (U16) ----
  const puttyConn = (o: Record<string, unknown> = {}) => ({
    kind: "connection", id: "db-putty", name: "db-putty", host: "10.20.0.77", port: 22, user: "admin", protocol: "ssh2", description: "", panel: "",
    secret_ref: null, key_path: null, use_agent: false, interactive: false, jump_host: null, auto_reconnect: false, inherit: { ...NO_INHERIT }, terminal_mouse: "putty", ...o,
  });
  const choose = async (page: Page, label: string) => {
    await rightClick(page, true); // Shift abre o menu em qualquer modo
    await page.getByRole("radio", { name: label, exact: true }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
  };

  await scenario("mouse por conexão: a conexão com modo próprio ignora o global (menu) e a outra segue o global", async (page) => {
    await openSession(page, "db-putty");
    await page.locator(".xterm-rows").last().dblclick({ position: { x: 8, y: 6 } });
    await expect.poll(() => clip(page)).toBe("Welcome"); // modo PuTTY próprio: selecionar copia
    await rightClick(page);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await openSession(page, "web-01");
    await rightClick(page); // o global é Menu
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
  }, { roots: [puttyConn()] });

  await scenario("mouse por conexão: mudar o global não afeta quem tem modo próprio", async (page) => {
    await openSession(page, "db-putty");
    await setMouse(page, "Windows Terminal");
    await rightClick(page);
    await expect(page.getByRole("menu")).toHaveCount(0); // continua PuTTY: botão direito cola, sem menu
    await setClip(page, "x");
    await selectFirstWord(page);
    await expect.poll(() => clip(page)).toBe("Welcome"); // PuTTY copia ao selecionar; Windows Terminal não copiaria
  }, { roots: [puttyConn()] });

  await scenario("mouse por conexão: o menu do terminal mostra o modo da conexão e troca na hora, com persistência", async (page) => {
    await openSession(page, "web-01");
    await rightClick(page, true);
    await expect(page.getByRole("radio", { name: "Global", exact: true })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await choose(page, "PuTTY");
    await expect.poll(async () => find((await disk(page)).roots, (n) => n.id === "web-01")).toMatchObject({ terminal_mouse: "putty" });
    await rightClick(page); // vale na hora, na sessão já aberta
    await expect(page.getByRole("menu")).toHaveCount(0);
    await rightClick(page, true);
    await expect(page.getByRole("radio", { name: "PuTTY", exact: true })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await choose(page, "Global"); // volta a seguir o global (Menu)
    await expect.poll(async () => (find((await disk(page)).roots, (n) => n.id === "web-01") as { terminal_mouse?: string | null }).terminal_mouse ?? null).toBeNull();
    await rightClick(page);
    await expect(page.getByRole("menu")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  await scenario("mouse por conexão: o diálogo da conexão tem o campo e grava", async (page) => {
    await treeRow(page, "web-01").hover();
    await treeRow(page, "web-01").getByTitle("Editar").click();
    const dlg = page.locator(".modal").first();
    await dlg.getByRole("tab", { name: "Terminal" }).click();
    const sel = dlg.getByLabel("Mouse no terminal desta conexão");
    await expect(sel).toHaveValue("");
    await sel.selectOption("windows");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => find((await disk(page)).roots, (n) => n.id === "web-01")).toMatchObject({ terminal_mouse: "windows" });
  });

  // ---- layout dos diálogos de configuração (U18) ----
  await scenario("layout: o cadastro da conexão e as Preferências são largos, com abas na lateral e sem rolagem horizontal", async (page) => {
    await treeRow(page, "web-01").hover();
    await treeRow(page, "web-01").getByTitle("Editar").click();
    const form = page.locator(".modal.conn");
    expect((await form.boundingBox())!.width).toBeGreaterThan(700);
    const formTabLeft = (await form.getByRole("tab").first().boundingBox())!.x;
    expect((await form.getByRole("tabpanel").boundingBox())!.x).toBeGreaterThan(formTabLeft + 120); // abas ao lado do conteúdo
    expect(await form.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await page.getByRole("button", { name: "Cancelar" }).click();
    await page.getByRole("button", { name: "Preferências" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    expect((await prefs.boundingBox())!.width).toBeGreaterThan(780);
    const tabs = prefs.getByRole("tablist", { name: "Seções das preferências" }).getByRole("tab");
    await expect(tabs).toHaveText(["Aparência", "Terminal", "Assistente de comandos", "Logs das sessões", "Sincronização", "Segurança"]);
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true"); // abre em Aparência
    const tabLeft = (await tabs.first().boundingBox())!.x;
    expect((await prefs.getByRole("tabpanel").boundingBox())!.x).toBeGreaterThan(tabLeft + 150); // abas ao lado do conteúdo
    const height = (await prefs.boundingBox())!.height;
    for (const name of ["Terminal", "Assistente de comandos", "Logs das sessões", "Sincronização", "Segurança", "Aparência"]) {
      await prefs.getByRole("tab", { name }).click();
      await expect(prefs.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
      await expect(prefs.getByRole("tabpanel")).toHaveCount(1); // só a aba escolhida
      expect(Math.abs((await prefs.boundingBox())!.height - height)).toBeLessThan(2); // o diálogo não muda de tamanho entre abas
      expect(await prefs.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    }
  });

  await scenario("layout: em janela estreita os diálogos viram uma coluna e cabem na tela", async (page) => {
    await page.setViewportSize({ width: 700, height: 800 });
    await page.getByRole("button", { name: "Preferências" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    const box = (await prefs.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(700);
    const lefts = [(await prefs.getByRole("tablist").boundingBox())!.x, (await prefs.getByRole("tabpanel").boundingBox())!.x];
    expect(lefts[1]).toBe(lefts[0]); // empilhadas
  });

  // ---- SFTP: painel de arquivos ----
  type Mock = { __mock: Record<string, (...a: unknown[]) => unknown> };
  const mock = <T,>(page: Page, fn: string, ...args: unknown[]) =>
    page.evaluate(([f, a]) => (window as unknown as Mock).__mock[f as string](...(a as unknown[])) as unknown, [fn, args] as const) as Promise<T>;
  const files = (page: Page) => page.getByRole("grid", { name: "Arquivos" });
  const fileRow = (page: Page, name: string) => files(page).locator(`[data-name="${name}"]`);
  const rowNames = (page: Page) => files(page).locator("[data-name]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.name));
  const openFiles = async (page: Page, conn = "web-01") => {
    await rowMenu(page, conn);
    await page.getByRole("menuitem", { name: "Abrir arquivos (SFTP)" }).click();
    await expect(files(page)).toBeVisible();
  };
  const sftpLog = (page: Page) => mock<{ op: string }[]>(page, "sftpLog");
  const transfer = (page: Page, name: string) => page.getByLabel("Transferências").locator(".sftp-transfer", { hasText: name });

  await scenario("arquivos: abrir pelo menu da conexão lista a pasta do usuário (pastas primeiro) sem escrever nada no servidor", async (page) => {
    await openFiles(page);
    await expect(tabs(page, "Arquivos · web-01")).toBeVisible();
    await expect(page.getByLabel("Caminho")).toHaveValue("/home/deploy");
    expect(await rowNames(page)).toEqual(["app", "atalho", "logs", ".bashrc", "backup.tar.gz", "notas.txt"]);
    await expect(fileRow(page, "backup.tar.gz")).toContainText("48 MB");
    await expect(fileRow(page, "notas.txt")).toContainText("rw-r--r--");
    await expect(fileRow(page, "atalho")).toContainText("→"); // link simbólico
    expect(await sftpLog(page)).toEqual([]); // só leitura: abrir e listar não altera nada
  });

  await scenario("arquivos: também abre pelo menu do terminal", async (page) => {
    await openSession(page, "web-01");
    await termMenu(page);
    await page.getByRole("menuitem", { name: "Abrir arquivos desta conexão" }).click();
    await expect(files(page)).toBeVisible();
  });

  await scenario("arquivos: navegar por duplo clique, trilha, pasta acima, caminho digitado e Backspace", async (page) => {
    await openFiles(page);
    await fileRow(page, "logs").dblclick();
    await expect(page.getByLabel("Caminho")).toHaveValue("/home/deploy/logs");
    expect(await rowNames(page)).toEqual(["access.log", "error.log"]);
    await page.getByRole("button", { name: "Pasta acima" }).click();
    await expect(page.getByLabel("Caminho")).toHaveValue("/home/deploy");
    await page.getByLabel("Caminho").fill("/home/deploy/app/../logs");
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Caminho")).toHaveValue("/home/deploy/logs"); // o servidor normaliza
    await page.getByRole("navigation", { name: "Trilha" }).getByRole("button", { name: "home", exact: true }).click();
    await expect(page.getByLabel("Caminho")).toHaveValue("/home");
    await fileRow(page, "deploy").click();
    await page.keyboard.press("Enter");
    await expect(page.getByLabel("Caminho")).toHaveValue("/home/deploy");
    await files(page).focus();
    await page.keyboard.press("Backspace");
    await expect(page.getByLabel("Caminho")).toHaveValue("/home");
  });

  await scenario("arquivos: caminho inexistente mostra o erro e fica onde estava", async (page) => {
    await openFiles(page);
    await page.getByLabel("Caminho").fill("/nao/existe");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert")).toContainText("não existe");
    await expect(page.getByLabel("Caminho")).toHaveValue("/home/deploy");
    expect(await rowNames(page)).toContain("notas.txt");
  });

  await scenario("arquivos: ocultos podem ser escondidos", async (page) => {
    await openFiles(page);
    await expect(fileRow(page, ".bashrc")).toBeVisible();
    await page.getByLabel("ocultos").uncheck();
    await expect(fileRow(page, ".bashrc")).toHaveCount(0);
    await page.getByLabel("ocultos").check();
    await expect(fileRow(page, ".bashrc")).toBeVisible();
  });

  await scenario("arquivos: nova pasta (nome inválido é recusado) e renomear com F2", async (page) => {
    await openFiles(page);
    await page.getByLabel("Nova pasta", { exact: true }).click();
    const dlg = page.getByRole("dialog", { name: "Nova pasta" });
    await dlg.getByLabel("Nome da pasta").fill("a/b");
    await dlg.getByRole("button", { name: "Criar" }).click();
    await expect(dlg).toContainText("não pode conter");
    await dlg.getByLabel("Nome da pasta").fill("relatorios");
    await dlg.getByRole("button", { name: "Criar" }).click();
    await expect(fileRow(page, "relatorios")).toBeVisible();
    await fileRow(page, "relatorios").click();
    await page.keyboard.press("F2");
    const ren = page.getByRole("dialog", { name: "Renomear" });
    await ren.getByLabel(/Novo nome/).fill("notas.txt"); // já existe: o servidor recusa
    await ren.getByRole("button", { name: "Renomear" }).click();
    await expect(page.getByRole("alert")).toContainText("já existe");
    await fileRow(page, "relatorios").click();
    await page.keyboard.press("F2");
    await page.getByRole("dialog", { name: "Renomear" }).getByLabel(/Novo nome/).fill("2026");
    await page.getByRole("dialog", { name: "Renomear" }).getByRole("button", { name: "Renomear" }).click();
    await expect(fileRow(page, "2026")).toBeVisible();
    await expect(fileRow(page, "relatorios")).toHaveCount(0);
  });

  await scenario("arquivos: apagar sempre pede confirmação; cancelar não apaga; pasta leva tudo dentro", async (page) => {
    await openFiles(page);
    await fileRow(page, "notas.txt").click();
    await page.getByRole("button", { name: "Apagar", exact: true }).click();
    await expect(dialog(page)).toContainText("notas.txt");
    await expect(dialog(page)).toContainText("não pode ser desfeito");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(fileRow(page, "notas.txt")).toBeVisible();
    expect(await sftpLog(page)).toEqual([]);
    await fileRow(page, "logs").click();
    await page.keyboard.press("Delete");
    await expect(dialog(page)).toContainText("tudo o que há dentro");
    await dialog(page).getByRole("button", { name: "Apagar" }).click();
    await expect(fileRow(page, "logs")).toHaveCount(0);
    expect(await sftpLog(page)).toEqual([{ op: "remove", path: "/home/deploy/logs", recursive: true }]);
    await fileRow(page, "notas.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Apagar…" }).click();
    await dialog(page).getByRole("button", { name: "Apagar" }).click();
    await expect(fileRow(page, "notas.txt")).toHaveCount(0);
  });

  await scenario("arquivos: enviar mostra o progresso e o arquivo aparece; existente pede para substituir", async (page) => {
    await mock(page, "setLocalSize", "/home/usuario/Documentos/relatorio.pdf", 90112);
    await openFiles(page);
    await page.getByRole("button", { name: "Enviar arquivos" }).click();
    await answerPicker(page, "/home/usuario/Documentos/relatorio.pdf");
    await expect(transfer(page, "relatorio.pdf")).toHaveAttribute("data-status", "done");
    await expect(transfer(page, "relatorio.pdf")).toContainText("Concluído");
    await expect(fileRow(page, "relatorio.pdf")).toContainText("88 KB");
    // de novo: já existe → pergunta; recusar não substitui
    await page.getByRole("button", { name: "Enviar arquivos" }).click();
    await answerPicker(page, "/home/usuario/Documentos/relatorio.pdf");
    await expect(dialog(page)).toContainText("Já existe");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByLabel("Transferências").locator(".sftp-transfer").nth(1)).toHaveAttribute("data-status", "cancelled");
    // e aceitando, substitui
    await page.getByRole("button", { name: "Enviar arquivos" }).click();
    await answerPicker(page, "/home/usuario/Documentos/relatorio.pdf");
    await dialog(page).getByRole("button", { name: "Substituir" }).click();
    await expect(page.getByLabel("Transferências").locator(".sftp-transfer").nth(2)).toHaveAttribute("data-status", "done");
    expect((await sftpLog(page)).map((l) => l.op)).toEqual(["upload", "upload"]);
  });

  await scenario("arquivos: baixar escolhe a pasta de destino; existente pede para substituir", async (page) => {
    await openFiles(page);
    await fileRow(page, "notas.txt").click();
    await fileRow(page, "backup.tar.gz").click({ modifiers: ["Control"] });
    await page.getByRole("button", { name: "Baixar" }).click();
    await answerPicker(page, "/home/usuario/Downloads");
    await expect(transfer(page, "notas.txt")).toHaveAttribute("data-status", "done");
    await expect(transfer(page, "backup.tar.gz")).toHaveAttribute("data-status", "done");
    await fileRow(page, "notas.txt").click();
    await page.getByRole("button", { name: "Baixar" }).click();
    await answerPicker(page, "/home/usuario/Downloads");
    await dialog(page).getByRole("button", { name: "Substituir" }).click();
    await expect(page.getByLabel("Transferências").locator(".sftp-transfer").nth(2)).toHaveAttribute("data-status", "done");
    const log = (await sftpLog(page)) as { op: string; to?: string; overwrite?: boolean }[];
    expect(log.map((l) => [l.op, l.to, l.overwrite])).toEqual([
      ["download", "/home/usuario/Downloads/backup.tar.gz", false], // na ordem da lista
      ["download", "/home/usuario/Downloads/notas.txt", false],
      ["download", "/home/usuario/Downloads/notas.txt", true],
    ]);
  });

  await scenario("arquivos: baixar uma pasta inteira (e arquivos juntos) e enviar uma pasta, com a mesma pergunta de substituir", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openFiles(page);
    await fileRow(page, "logs").click();
    await expect(page.getByRole("button", { name: "Baixar" })).toBeEnabled(); // pasta também baixa
    await page.getByRole("button", { name: "Baixar" }).click();
    await answerPicker(page, "/home/usuario/Downloads");
    await expect(transfer(page, "logs")).toHaveAttribute("data-status", "done");
    await expect(transfer(page, "logs")).toContainText("Concluído");
    expect((await sftpLog(page)).map((l) => l)).toEqual([{ op: "copy", from: "web-01:/home/deploy/logs", to: "local:/home/usuario/Downloads/logs", existing: "fail" }]);
    // de novo: a pasta já existe no destino → pergunta
    await fileRow(page, "logs").click();
    await page.getByRole("button", { name: "Baixar" }).click();
    await answerPicker(page, "/home/usuario/Downloads");
    await expect(dialog(page)).toContainText("Já existe");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    // enviar uma pasta deste computador
    await page.getByRole("button", { name: "Enviar pasta" }).click();
    await answerPicker(page, "/home/usuario/Documentos");
    await expect(transfer(page, "Documentos")).toHaveAttribute("data-status", "done");
    await expect(fileRow(page, "Documentos")).toBeVisible();
    const copies = (await sftpLog(page)) as { op: string; from?: string; to?: string }[];
    expect(copies.at(-1)).toMatchObject({ op: "copy", from: "local:/home/usuario/Documentos", to: "web-01:/home/deploy/Documentos" });
  });

  await scenario("arquivos: cancelar uma transferência em andamento", async (page) => {
    await mock(page, "setTransferDelay", 400);
    await openFiles(page);
    await fileRow(page, "backup.tar.gz").click();
    await page.getByRole("button", { name: "Baixar" }).click();
    await answerPicker(page, "/home/usuario/Downloads");
    await expect(transfer(page, "backup.tar.gz")).toHaveAttribute("data-status", "running");
    await page.getByRole("button", { name: "Cancelar backup.tar.gz" }).click();
    await expect(transfer(page, "backup.tar.gz")).toHaveAttribute("data-status", "cancelled");
    expect(await sftpLog(page)).toEqual([]);
  });

  await scenario("arquivos: servidor sem SFTP mostra o erro e dá para tentar de novo", async (page) => {
    await mock(page, "behavior", "web-01", { noSftp: true });
    await rowMenu(page, "web-01");
    await page.getByRole("menuitem", { name: "Abrir arquivos (SFTP)" }).click();
    await expect(page.getByRole("alert")).toContainText("não oferece SFTP");
    await mock(page, "behavior", "web-01", { noSftp: false });
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(files(page)).toBeVisible();
  });

  await scenario("arquivos: host desconhecido pede confirmação antes de confiar", async (page) => {
    await mock(page, "behavior", "web-02", { unknownHost: true });
    await rowMenu(page, "web-02");
    await page.getByRole("menuitem", { name: "Abrir arquivos (SFTP)" }).click();
    await expect(dialog(page).locator(".confirm-detail code")).toContainText("SHA256:");
    await dialog(page).getByRole("button", { name: "Confiar e continuar" }).click();
    await expect(files(page)).toBeVisible();
  });

  // ---- SFTP: visão em dois painéis ----
  const viewSwitch = (page: Page) => page.getByRole("radiogroup", { name: "Visão dos arquivos" });
  const openCommander = async (page: Page, conn = "web-01") => {
    await rowMenu(page, conn);
    await page.getByRole("menuitem", { name: "Abrir arquivos (SFTP)" }).click();
    await viewSwitch(page).getByRole("radio", { name: "Dois painéis" }).click();
    await expect(pane(page, "left").getByRole("grid", { name: "Arquivos" })).toBeVisible();
    await expect(pane(page, "right").getByRole("grid", { name: "Arquivos" })).toBeVisible();
  };
  const pane = (page: Page, side: "left" | "right") => page.getByRole("region", { name: side === "left" ? /Painel esquerdo/ : /Painel direito/ });
  const prow = (page: Page, side: "left" | "right", name: string) => pane(page, side).locator(`[data-name="${name}"]`);
  const pnames = (page: Page, side: "left" | "right") => pane(page, side).locator("[data-name]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.name));
  const ptransfer = (page: Page, name: string) => page.getByLabel("Transferências").locator(".sftp-transfer", { hasText: name });
  const sourceOf = (page: Page, side: "left" | "right") => pane(page, side).getByLabel(/Origem do painel/);

  await scenario("dois painéis: abre pela mesma entrada do SFTP, trocando a visão na própria aba (este computador à esquerda, a conexão à direita)", async (page) => {
    await openCommander(page);
    await expect(tabs(page, "Arquivos · web-01")).toBeVisible();
    await expect(sourceOf(page, "left")).toHaveValue("local");
    await expect(sourceOf(page, "right")).toHaveValue("web-01");
    await expect(pane(page, "left").getByLabel("Caminho")).toHaveValue("/home/usuario");
    await expect(pane(page, "right").getByLabel("Caminho")).toHaveValue("/home/deploy");
    expect(await pnames(page, "left")).toEqual([".ssh", "Documentos", "Downloads", "exportacao-mremoteng.xml", "foto.png", "notas-local.txt"]);
    expect(await pnames(page, "right")).toContain("backup.tar.gz");
    expect(await mock<unknown[]>(page, "sftpLog")).toEqual([]); // abrir e listar não altera nada
    // uma só entrada (SFTP) e uma só aba: voltar para a lista reabre a mesma conexão
    await expect(tabs(page, "Arquivos · web-01")).toHaveCount(1);
    await viewSwitch(page).getByRole("radio", { name: "Lista" }).click();
    await expect(files(page)).toBeVisible();
    await expect(page.getByLabel("Caminho")).toHaveValue("/home/deploy");
    await expect(tabs(page, "Arquivos · web-01")).toHaveCount(1);
    await expect(viewSwitch(page).getByRole("radio", { name: "Lista" })).toHaveAttribute("aria-checked", "true");
  });

  await scenario("arquivos: a última visão escolhida é lembrada ao abrir outra aba de arquivos", async (page) => {
    await openCommander(page);
    await rowMenu(page, "web-02");
    await page.getByRole("menuitem", { name: "Abrir arquivos (SFTP)" }).click();
    await expect(tabs(page, "Arquivos · web-02")).toBeVisible();
    await expect(pane(page, "right").getByLabel(/Origem do painel/)).toHaveValue("web-02");
    await expect(viewSwitch(page).getByRole("radio", { name: "Dois painéis" })).toHaveAttribute("aria-checked", "true");
  });

  await scenario("dois painéis: copiar um arquivo do computador para o servidor (botão), com progresso e lista atualizada", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openCommander(page);
    await prow(page, "left", "foto.png").click();
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    await expect(ptransfer(page, "foto.png")).toHaveAttribute("data-status", "done");
    await expect(ptransfer(page, "foto.png")).toContainText("350 KB");
    await expect(prow(page, "right", "foto.png")).toBeVisible();
    expect(await mock<unknown[]>(page, "sftpLog")).toEqual([{ op: "copy", from: "local:/home/usuario/foto.png", to: "web-01:/home/deploy/foto.png", existing: "fail" }]);
    await expect(prow(page, "left", "foto.png")).toBeVisible(); // copiar não tira da origem
  });

  await scenario("dois painéis: copiar uma pasta inteira e depois resolver o que já existe (cancelar, pular, substituir)", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openCommander(page);
    await prow(page, "left", "Documentos").dblclick();
    await prow(page, "left", "contratos").click();
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    await expect(ptransfer(page, "contratos")).toHaveAttribute("data-status", "done");
    await expect(ptransfer(page, "contratos")).toContainText("2 arquivo(s)");
    await prow(page, "right", "contratos").dblclick();
    await expect.poll(() => pnames(page, "right")).toEqual(["a.pdf", "b.pdf"]);
    await pane(page, "right").getByRole("button", { name: "Pasta acima" }).click();
    // de novo: pergunta
    await prow(page, "left", "contratos").click();
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    const ask = page.getByRole("dialog", { name: "Já existe" });
    await expect(ask).toContainText("contratos");
    await ask.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByLabel("Transferências").locator(".sftp-transfer").nth(1)).toHaveAttribute("data-status", "cancelled");
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    await page.getByRole("dialog", { name: "Já existe" }).getByRole("button", { name: "Pular os que já existem" }).click();
    await expect(page.getByLabel("Transferências").locator(".sftp-transfer").nth(2)).toContainText("já existia");
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    await page.getByRole("dialog", { name: "Já existe" }).getByRole("button", { name: "Substituir" }).click();
    await expect(page.getByLabel("Transferências").locator(".sftp-transfer").nth(3)).toHaveAttribute("data-status", "done");
    const log = (await mock<{ op: string; existing: string }[]>(page, "sftpLog")).map((l) => l.existing);
    expect(log).toEqual(["fail", "skip", "overwrite"]);
  });

  await scenario("dois painéis: arrastar de um lado para o outro copia (servidor → computador)", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openCommander(page);
    await prow(page, "left", "Downloads").dblclick();
    await prow(page, "right", "notas.txt").dragTo(pane(page, "left").locator(".sftp-list"));
    await expect(ptransfer(page, "notas.txt")).toHaveAttribute("data-status", "done");
    await expect(prow(page, "left", "notas.txt")).toBeVisible();
    const log = await mock<{ op: string; from: string; to: string }[]>(page, "sftpLog");
    expect([log[0].from, log[0].to]).toEqual(["web-01:/home/deploy/notas.txt", "local:/home/usuario/Downloads/notas.txt"]);
  });

  await scenario("dois painéis: F5 copia a seleção do painel ativo", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openCommander(page);
    await prow(page, "left", "notas-local.txt").click();
    await page.keyboard.press("F5");
    await expect(ptransfer(page, "notas-local.txt")).toHaveAttribute("data-status", "done");
    await expect(prow(page, "right", "notas-local.txt")).toBeVisible();
  });

  await scenario("dois painéis: copiar entre dois servidores (web-01 → web-02), uma pasta inteira", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openCommander(page);
    await sourceOf(page, "left").selectOption("web-02");
    await expect(pane(page, "left").getByLabel("Caminho")).toHaveValue("/home/deploy");
    await prow(page, "right", "logs").click();
    await page.getByRole("button", { name: /Copiar para a esquerda/ }).click();
    await page.getByRole("dialog", { name: "Já existe" }).getByRole("button", { name: "Substituir" }).click(); // os dois servidores de teste têm a mesma pasta
    await expect(ptransfer(page, "logs")).toHaveAttribute("data-status", "done");
    await expect(ptransfer(page, "logs")).toContainText("web-01 → web-02");
    await expect(ptransfer(page, "logs")).toContainText("2 arquivo(s)");
    const log = await mock<{ op: string; from: string; to: string; existing: string }[]>(page, "sftpLog");
    expect([log[0].from, log[0].to, log[0].existing]).toEqual(["web-01:/home/deploy/logs", "web-02:/home/deploy/logs", "overwrite"]);
  });

  await scenario("dois painéis: sem seleção avisa; pasta não vai para dentro dela mesma", async (page) => {
    await openCommander(page);
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    await expect(page.getByRole("alert")).toContainText("Selecione o que copiar");
    await sourceOf(page, "right").selectOption("local");
    await expect(pane(page, "right").getByLabel("Caminho")).toHaveValue("/home/usuario");
    await prow(page, "right", "Documentos").dblclick();
    await prow(page, "left", "Documentos").click();
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    await expect(ptransfer(page, "Documentos")).toHaveAttribute("data-status", "error");
    await expect(ptransfer(page, "Documentos")).toContainText("dentro da própria pasta");
  });

  await scenario("dois painéis: apagar no computador pede confirmação e diz que é deste computador", async (page) => {
    await openCommander(page);
    await prow(page, "left", "notas-local.txt").click();
    await pane(page, "left").getByRole("button", { name: "Apagar", exact: true }).click();
    await expect(dialog(page)).toContainText("deste computador");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(prow(page, "left", "notas-local.txt")).toBeVisible();
    await prow(page, "left", "notas-local.txt").click(); // devolve o foco ao painel
    await page.keyboard.press("Delete");
    await dialog(page).getByRole("button", { name: "Apagar" }).click();
    await expect(prow(page, "left", "notas-local.txt")).toHaveCount(0);
  });

  await scenario("dois painéis: cancelar uma cópia em andamento", async (page) => {
    await mock(page, "setTransferDelay", 400);
    await openCommander(page);
    await prow(page, "left", "foto.png").click();
    await page.getByRole("button", { name: /Copiar para a direita/ }).click();
    await expect(ptransfer(page, "foto.png")).toHaveAttribute("data-status", "running");
    await page.getByRole("button", { name: "Cancelar foto.png" }).click();
    await expect(ptransfer(page, "foto.png")).toHaveAttribute("data-status", "cancelled");
    await expect(prow(page, "right", "foto.png")).toHaveCount(0);
  });

  await scenario("dois painéis: servidor sem SFTP mostra o erro só nesse lado e permite tentar de novo", async (page) => {
    await mock(page, "behavior", "web-01", { noSftp: true });
    await rowMenu(page, "web-01");
    await page.getByRole("menuitem", { name: "Abrir arquivos (SFTP)" }).click();
    await expect(page.getByRole("alert")).toContainText("não oferece SFTP"); // a troca de visão está disponível mesmo com erro
    await viewSwitch(page).getByRole("radio", { name: "Dois painéis" }).click();
    await expect(pane(page, "right").getByRole("alert")).toContainText("não oferece SFTP");
    await expect(pane(page, "left").getByRole("grid", { name: "Arquivos" })).toBeVisible(); // o computador segue funcionando
    await mock(page, "behavior", "web-01", { noSftp: false });
    await pane(page, "right").getByRole("button", { name: "Tentar de novo" }).click();
    await expect(pane(page, "right").getByRole("grid", { name: "Arquivos" })).toBeVisible();
  });

  // ---- gestão dos comandos lembrados (U20) ----
  const NOWMS = Date.now();
  const SEED_HISTORY = {
    "web-01": [
      { c: "dmesg", n: 1, t: NOWMS - 60_000 },
      { c: "ls -la", n: 5, t: NOWMS - 3 * 3600_000 },
      { c: "df -h", n: 2, t: NOWMS - 30 * 3600_000 },
      { c: "systemctl status nginx", n: 1, t: NOWMS - 5 * 86400_000 },
    ],
    "web-02": [{ c: "uptime", n: 3, t: NOWMS - 120_000 }],
    "conexao-apagada": [{ c: "echo velho", n: 1, t: NOWMS - 50 * 86400_000 }],
  };
  const cmdDlg = (page: Page) => page.getByRole("dialog", { name: "Comandos lembrados" });
  const openManager = async (page: Page) => {
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    await page.getByRole("button", { name: "Gerenciar comandos…" }).click();
    await expect(cmdDlg(page)).toBeVisible();
    return cmdDlg(page);
  };
  const cmdRows = (page: Page) => cmdDlg(page).locator("[data-command]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.command));
  const diskHistory = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem("__mock_state__") ?? "{}").history ?? {}) as Promise<Record<string, { c: string; n: number; p?: boolean }[]>>;
  const withHistory = { history: SEED_HISTORY };

  await scenario("comandos lembrados: abre pelas Preferências e mostra todas as conexões, com uso e último uso", async (page) => {
    const d = await openManager(page);
    await expect(d.getByLabel("Conexão", { exact: true })).toHaveValue("");
    await expect(d.getByRole("option", { name: "Todas (6)" })).toBeAttached();
    expect(await cmdRows(page)).toEqual(["dmesg", "uptime", "ls -la", "df -h", "systemctl status nginx", "echo velho"]); // do mais recente ao mais antigo
    await expect(d.locator('[data-command="ls -la"]')).toContainText("web-01");
    await expect(d.locator('[data-command="ls -la"]')).toContainText("há 3 h");
    await expect(d.locator('[data-command="df -h"]')).toContainText("ontem");
    await expect(d.locator('[data-command="echo velho"]')).toContainText("(conexão removida)");
    await expect(d).toContainText("6 comandos");
    await d.getByRole("button", { name: "Fechar" }).click();
    await expect(page.getByRole("dialog", { name: "Preferências" })).toBeVisible(); // volta às Preferências
  }, withHistory);

  await scenario("comandos lembrados: filtra por conexão e busca por trecho sem diferenciar maiúsculas", async (page) => {
    const d = await openManager(page);
    await d.getByLabel("Conexão", { exact: true }).selectOption({ label: "web-01 (4)" });
    expect(await cmdRows(page)).toEqual(["dmesg", "ls -la", "df -h", "systemctl status nginx"]);
    await expect(d.getByRole("columnheader", { name: "Conexão" })).toHaveCount(0); // numa conexão só, a coluna some
    await d.getByLabel("Buscar comando").fill("  STATUS ");
    expect(await cmdRows(page)).toEqual(["systemctl status nginx"]);
    await d.getByLabel("Buscar comando").fill("zzz");
    await expect(d).toContainText("Nada encontrado");
    await expect(d).toContainText("0 de 6");
  }, withHistory);

  await scenario("comandos lembrados: fixar põe o comando primeiro e ele passa a ser a sugestão no terminal", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click();
    await page.keyboard.type("d", { delay: 20 });
    await expect(page.locator(".cmd-ghost")).toHaveAttribute("data-ghost", "mesg"); // o mais recente (dmesg)
    await page.keyboard.press("Backspace");
    const d = await openManager(page);
    await d.getByRole("button", { name: "Fixar df -h" }).click();
    expect((await cmdRows(page))[0]).toBe("df -h"); // fixado vai para o topo mesmo sendo antigo
    await expect.poll(async () => (await diskHistory(page))["web-01"].find((e) => e.c === "df -h")?.p).toBe(true);
    await d.getByRole("button", { name: "Fechar" }).click();
    await page.keyboard.press("Escape");
    await page.locator(".xterm").last().click();
    await page.keyboard.type("d", { delay: 20 });
    await expect(page.locator(".cmd-ghost")).toHaveAttribute("data-ghost", "f -h"); // agora o fixado vence
  }, withHistory);

  await scenario("comandos lembrados: adicionar (fixa), recusa segredo e espaço no início", async (page) => {
    const d = await openManager(page);
    await d.getByLabel("Conexão", { exact: true }).selectOption({ label: "web-02 (1)" });
    await d.getByRole("button", { name: "Adicionar" }).click();
    await d.getByLabel("Novo comando", { exact: true }).fill("mysql -u root -pSuperSecreta123");
    await d.getByRole("button", { name: "Adicionar e fixar" }).click();
    await expect(d.getByRole("alert")).toContainText("senha ou chave");
    await d.getByLabel("Novo comando", { exact: true }).fill(" ls");
    await d.getByRole("button", { name: "Adicionar e fixar" }).click();
    await expect(d.getByRole("alert")).toContainText("começam com espaço");
    await d.getByLabel("Novo comando", { exact: true }).fill("journalctl -u nginx -f");
    await d.getByRole("button", { name: "Adicionar e fixar" }).click();
    expect((await cmdRows(page))[0]).toBe("journalctl -u nginx -f");
    await expect(d.locator('[data-command="journalctl -u nginx -f"]').getByRole("button", { name: /Soltar/ })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await diskHistory(page))["web-02"].map((e) => e.c)).toContain("journalctl -u nginx -f");
  }, withHistory);

  await scenario("comandos lembrados: adicionar sem escolher a conexão (em «Todas») pede a conexão", async (page) => {
    const d = await openManager(page);
    await d.getByRole("button", { name: "Adicionar" }).click();
    await d.getByLabel("Novo comando", { exact: true }).fill("uname -a");
    await d.getByRole("button", { name: "Adicionar e fixar" }).click();
    await expect(d.getByRole("alert")).toContainText("Escolha a conexão");
    await d.getByLabel("Conexão do novo comando").selectOption({ label: "web-01" });
    await d.getByRole("button", { name: "Adicionar e fixar" }).click();
    await expect.poll(async () => (await diskHistory(page))["web-01"].map((e) => e.c)).toContain("uname -a");
  }, withHistory);

  await scenario("comandos lembrados: editar (duplo clique) troca o texto e persiste; texto inválido é recusado", async (page) => {
    const d = await openManager(page);
    await d.locator('[data-command="ls -la"]').dblclick();
    const ed = page.getByRole("dialog", { name: "Editar comando" });
    await ed.getByLabel("Comando").fill("ls -lah");
    await ed.getByRole("button", { name: "Salvar" }).click();
    await expect(d.locator('[data-command="ls -lah"]')).toBeVisible();
    await expect(d.locator('[data-command="ls -la"]')).toHaveCount(0);
    await expect.poll(async () => (await diskHistory(page))["web-01"].map((e) => e.c)).toContain("ls -lah");
    await d.locator('[data-command="ls -lah"]').dblclick();
    await page.getByRole("dialog", { name: "Editar comando" }).getByLabel("Comando").fill("mysql -u root -pSuperSecreta123");
    await page.getByRole("dialog", { name: "Editar comando" }).getByRole("button", { name: "Salvar" }).click();
    await expect(page.getByRole("dialog", { name: "Editar comando" })).toContainText("senha ou chave"); // o mesmo filtro de segredos do assistente
  }, withHistory);

  await scenario("comandos lembrados: remover vários pede confirmação; cancelar mantém", async (page) => {
    const d = await openManager(page);
    await d.locator('[data-command="dmesg"]').click();
    await d.locator('[data-command="uptime"]').click({ modifiers: ["Control"] });
    await d.getByRole("button", { name: "Remover", exact: true }).click();
    await expect(dialog(page)).toContainText("2 comandos");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    expect(await cmdRows(page)).toContain("dmesg");
    await d.getByRole("button", { name: "Remover", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Remover" }).click();
    expect(await cmdRows(page)).toEqual(["ls -la", "df -h", "systemctl status nginx", "echo velho"]);
    await expect.poll(async () => (await diskHistory(page))["web-02"]).toBeUndefined(); // a conexão ficou sem nada
  }, withHistory);

  await scenario("comandos lembrados: apagar todos de uma conexão", async (page) => {
    const d = await openManager(page);
    await expect(d.getByRole("button", { name: /Apagar todos desta conexão/ })).toHaveCount(0); // só com uma conexão escolhida
    await d.getByLabel("Conexão", { exact: true }).selectOption({ label: "web-01 (4)" });
    await d.getByRole("button", { name: /Apagar todos desta conexão/ }).click();
    await expect(dialog(page)).toContainText("web-01");
    await dialog(page).getByRole("button", { name: "Apagar" }).click();
    await expect(d.getByLabel("Conexão", { exact: true })).toHaveValue(""); // volta para todas
    expect(await cmdRows(page)).toEqual(["uptime", "echo velho"]);
    await expect.poll(async () => (await diskHistory(page))["web-01"]).toBeUndefined();
  }, withHistory);

  await scenario("comandos lembrados: copiar para outra conexão e criar snippet", async (page) => {
    const d = await openManager(page);
    await d.getByLabel("Conexão", { exact: true }).selectOption({ label: "web-01 (4)" });
    await d.locator('[data-command="ls -la"]').click();
    await d.getByRole("button", { name: "Copiar para…" }).click();
    await page.getByRole("menuitem", { name: "web-02" }).click();
    await expect(d).toContainText("1 comando copiado para web-02");
    await expect.poll(async () => (await diskHistory(page))["web-02"].map((e) => e.c)).toContain("ls -la");
    expect((await diskHistory(page))["web-01"].map((e) => e.c)).toContain("ls -la"); // a origem fica
    await d.getByRole("button", { name: "Criar snippet" }).click();
    await expect(d).toContainText("Snippet «ls -la» criado");
    await expect.poll(async () => ((await page.evaluate(() => JSON.parse(sessionStorage.getItem("__mock_state__") ?? "{}").snippets ?? [])) as { command: string; run: boolean }[])).toEqual([expect.objectContaining({ command: "ls -la", run: false })]);
    await d.getByRole("button", { name: "Criar snippet" }).click();
    await expect(d).toContainText("Já existe um snippet com este comando");
  }, withHistory);

  await scenario("comandos lembrados: avisa quando o assistente está desligado", async (page) => {
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    await page.getByRole("radio", { name: /Desligado/ }).check();
    await page.getByRole("button", { name: "Gerenciar comandos…" }).click();
    await expect(cmdDlg(page)).toContainText("O assistente está desligado");
    expect(await cmdRows(page)).toContain("dmesg"); // o que já existe continua aí
  }, withHistory);

  // ---- logs das sessões (U21) ----
  const rec = (page: Page) => page.getByRole("button", { name: "Sessão sendo gravada em log" });
  const openPrefsDlg = async (page: Page) => {
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Logs das sessões" }).click();
    return page.getByRole("dialog", { name: "Preferências" });
  };
  /** Abre a edição da conexão (na aba pedida; o formulário tem abas: Geral, Acesso, Terminal, Túneis e Logs). */
  const editConn = async (page: Page, name: string, tab: "Geral" | "Acesso" | "Terminal" | "Túneis" | "Logs" = "Geral") => {
    await treeRow(page, name).hover();
    await treeRow(page, name).getByTitle("Editar").click();
    const dlg = page.locator(".modal").first();
    if (tab !== "Geral") await dlg.getByRole("tab", { name: tab }).click();
    return dlg;
  };

  // ---- script de inicialização (U19) ----
  const scriptField = (dlg: ReturnType<Page["locator"]>) => dlg.getByLabel("Script de inicialização", { exact: true });
  const scriptTermText = async (page: Page) => (await termLines(page)).join("\n");
  const savedScript = async (page: Page, id: string) => (find((await disk(page)).roots, (n) => n.id === id) as { startup_script?: string | null }).startup_script ?? null;

  await scenario("script de inicialização: roda as linhas na ordem quando o terminal inicia, sem entrar no histórico do assistente", async (page) => {
    const dlg = await editConn(page, "web-01", "Terminal");
    await dlg.locator(".fld", { hasText: "Script de inicialização" }).getByLabel("Herdar da pasta").uncheck().catch(() => undefined);
    await scriptField(dlg).fill("echo primeiro\n\necho segundo\necho terceiro");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(() => savedScript(page, "web-01")).toContain("primeiro");
    await openSession(page, "web-01");
    await expect.poll(() => scriptTermText(page), { timeout: 15000 }).toMatch(/primeiro[\s\S]*segundo[\s\S]*terceiro/);
    await expect(page.locator(".script-badge")).toHaveCount(0); // terminou
    // o que o script digita nunca vira histórico do assistente
    await page.waitForTimeout(1200);
    const hist = JSON.stringify((await page.evaluate(() => JSON.parse(sessionStorage.getItem("__mock_state__") ?? "{}").history ?? {})));
    expect(hist).not.toContain("primeiro");
  });

  await scenario("script de inicialização: roda de novo a cada reconexão (a sessão nova é um terminal novo)", async (page) => {
    const dlg = await editConn(page, "web-01", "Terminal");
    await scriptField(dlg).fill("echo ola-script");
    await dlg.getByLabel(/Reconectar automaticamente/).check().catch(() => undefined);
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await openSession(page, "web-01");
    await expect.poll(async () => ((await scriptTermText(page)).match(/ola-script/g) ?? []).length, { timeout: 15000 }).toBeGreaterThanOrEqual(2); // o comando e o eco
    await page.evaluate(() => (window as unknown as { __mock: { drop(id: string): void } }).__mock.drop("web-01"));
    await page.getByRole("button", { name: /Reconectar|Agora/ }).first().click();
    await expect.poll(async () => ((await scriptTermText(page)).match(/ola-script/g) ?? []).length, { timeout: 20000 }).toBeGreaterThanOrEqual(4); // de novo, na sessão nova
  });

  await scenario("script de inicialização: a pasta define e a conexão herda (campo desabilitado com o texto da pasta)", async (page) => {
    await treeRow(page, "Produção").hover();
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar", exact: true }).click();
    const fdlg = page.locator(".modal").first();
    await fdlg.getByLabel("Script de inicialização", { exact: false }).first().check().catch(() => undefined);
    await fdlg.getByRole("checkbox", { name: "Script de inicialização" }).check();
    await fdlg.getByLabel("Script de inicialização padrão").fill("echo da-pasta");
    await fdlg.getByRole("button", { name: "Salvar" }).click();
    const dlg = await editConn(page, "web-02", "Terminal");
    await dlg.locator(".fld", { hasText: "Script de inicialização" }).getByLabel("Herdar da pasta").check();
    await expect(scriptField(dlg)).toBeDisabled();
    await expect(scriptField(dlg)).toHaveValue("echo da-pasta");
    await expect(scriptField(dlg)).toHaveAttribute("title", /Produção/);
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await openSession(page, "web-02");
    await expect.poll(() => scriptTermText(page), { timeout: 15000 }).toContain("da-pasta");
  });

  await scenario("script de inicialização: Pular interrompe o resto", async (page) => {
    const dlg = await editConn(page, "web-01", "Terminal");
    await scriptField(dlg).fill(Array.from({ length: 8 }, (_, i) => `echo etapa${i + 1}`).join("\n"));
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await openSession(page, "web-01");
    await expect(page.locator(".script-badge")).toContainText("de 8");
    await page.locator(".script-badge").getByRole("button", { name: "Pular" }).click();
    await expect(page.locator(".script-badge")).toHaveCount(0);
    await page.waitForTimeout(1500);
    expect(await scriptTermText(page)).not.toContain("etapa8");
  });

  await scenario("script de inicialização: grande demais é recusado ao salvar e vazio não grava nada", async (page) => {
    const dlg = await editConn(page, "web-01", "Terminal");
    await scriptField(dlg).fill(Array.from({ length: 101 }, (_, i) => `echo ${i}`).join("\n"));
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(dlg).toContainText("linhas demais");
    await scriptField(dlg).fill("   \n  ");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(dlg).toHaveCount(0);
    expect(await savedScript(page, "web-01")).toBeNull();
  });

  // ---- edição da conexão: campos herdados aparecem desabilitados, sem textos "Herdado de…" ----
  await scenario("conexão: os campos herdados mostram o valor da pasta, desabilitados e sem texto explicativo", async (page) => {
    const dlg = await editConn(page, "web-01", "Acesso"); // web-01 herda usuário, autenticação e reconexão de «Produção»
    await expect(dlg).not.toContainText("Herdado de"); // nada de texto fixo ocupando a janela
    const user = dlg.locator(".fld", { hasText: "Usuário" }).locator("input:not([type=checkbox])");
    await expect(user).toBeDisabled();
    await expect(user).toHaveValue("deploy"); // o valor da pasta
    await expect(user).toHaveAttribute("title", /Produção/); // a origem fica na dica
    await expect(dlg.getByLabel("Senha herdada da pasta")).toBeDisabled(); // o mesmo campo, sem mostrar a senha
    await expect(dlg.getByLabel("Senha herdada da pasta")).toHaveValue("");
    await expect(dlg.getByRole("button", { name: "Chave privada" })).toBeDisabled();
    await expect(dlg.getByRole("button", { name: "Senha", exact: true })).toHaveClass(/on/); // o método herdado aparece marcado
    // desmarcar "Herdar da pasta" libera o campo
    await dlg.locator(".fld", { hasText: "Usuário" }).getByLabel("Herdar da pasta").uncheck();
    await expect(user).toBeEnabled();
    await dlg.getByRole("tab", { name: "Terminal" }).click();
    await expect(dlg.getByLabel(/Reconectar automaticamente/)).toBeDisabled();
    await expect(dlg.getByLabel(/Reconectar automaticamente/)).toBeChecked(); // o da pasta (ligado)
  });

  // ---- prefixo/sufixo de host definidos na pasta ----
  const setFolderHostParts = async (page: Page, folder: string, prefix: string | null, suffix: string | null) => {
    await treeRow(page, folder).hover();
    await treeRow(page, folder).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar", exact: true }).click();
    const f = page.locator(".modal").first();
    if (prefix !== null) { await f.getByRole("checkbox", { name: "Prefixo do host" }).check(); await f.getByLabel("Prefixo do host", { exact: true }).last().fill(prefix); }
    if (suffix !== null) { await f.getByRole("checkbox", { name: "Sufixo do host" }).check(); await f.getByLabel("Sufixo do host", { exact: true }).last().fill(suffix); }
    return f;
  };
  const openedHosts = (page: Page) => mock<{ id: string; host: string }[]>(page, "opened");

  await scenario("host da pasta: a conexão guarda só o meio e conecta no host completo (prefixo + meio + sufixo)", async (page) => {
    const f = await setFolderHostParts(page, "Produção", "10.51.10.", ".corp");
    await expect(f).toContainText("10.51.10.21.corp"); // exemplo ao vivo no formulário da pasta
    await f.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (find((await disk(page)).roots, (n) => n.id === "prod") as { defaults?: { host_prefix?: string; host_suffix?: string } }).defaults).toMatchObject({ host_prefix: "10.51.10.", host_suffix: ".corp" });
    // conexão nova DENTRO da pasta: completar pela pasta já vem ligado
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Nova conexão aqui" }).click();
    const dlg = page.locator(".modal").first();
    await expect(dlg.getByLabel("Completar o host com o prefixo/sufixo da pasta")).toBeChecked();
    await expect(dlg.getByTestId("host-prefix")).toHaveText("10.51.10.");
    await expect(dlg.getByTestId("host-suffix")).toHaveText(".corp");
    await dlg.getByLabel("Nome").fill("app-21");
    await dlg.getByLabel("Host", { exact: true }).fill("21");
    await expect(dlg.getByTestId("host-full")).toHaveText("10.51.10.21.corp");
    await dlg.getByRole("tab", { name: "Acesso" }).click();
    await dlg.locator(".fld", { hasText: "Usuário" }).locator("input:not([type=checkbox])").fill("ana");
    await dlg.getByRole("button", { name: "Agente SSH" }).click();
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => find((await disk(page)).roots, (n) => n.name === "app-21")).toMatchObject({ host: "21", inherit: { host: true } });
    await treeRow(page, "app-21").dblclick();
    await expect.poll(async () => (await openedHosts(page)).at(-1)).toMatchObject({ host: "10.51.10.21.corp" });
    // e uma conexão que não completa continua com o host que tem
    await openSession(page, "web-01");
    await expect.poll(async () => (await openedHosts(page)).at(-1)).toMatchObject({ id: "web-01", host: "10.20.0.11" });
  });

  await scenario("host da pasta: desligar «completar» volta ao host digitado; sem prefixo/sufixo o campo é o de sempre", async (page) => {
    const dlg0 = await editConn(page, "web-01");
    await expect(dlg0.getByLabel("Completar o host com o prefixo/sufixo da pasta")).toHaveCount(0); // a pasta não define nada
    await dlg0.getByRole("button", { name: "Cancelar" }).click();
    const f = await setFolderHostParts(page, "Produção", "10.20.0.", null);
    await f.getByRole("button", { name: "Salvar" }).click();
    const dlg = await editConn(page, "web-01");
    const toggle = dlg.getByLabel("Completar o host com o prefixo/sufixo da pasta");
    await expect(toggle).not.toBeChecked(); // conexão existente: não muda sozinha
    await toggle.check();
    await dlg.getByLabel("Host", { exact: true }).fill("11");
    await expect(dlg.getByTestId("host-full")).toHaveText("10.20.0.11");
    await toggle.uncheck();
    await expect(dlg.getByLabel("Host", { exact: true })).toHaveValue("11"); // o texto não se perde
    await dlg.getByRole("button", { name: "Cancelar" }).click();
  });

  await scenario("host da pasta: prefixo/sufixo com caracteres inválidos são recusados", async (page) => {
    const f = await setFolderHostParts(page, "Produção", "10.51 /x", null);
    await f.getByRole("button", { name: "Salvar" }).click();
    await expect(f).toContainText("prefixo do host só pode ter");
  });

  await scenario("edição da conexão: abas Geral, Acesso, Terminal, Túneis e Logs, de tamanho fixo e sem rolagem horizontal", async (page) => {
    const dlg = await editConn(page, "web-01");
    const tabs = dlg.getByRole("tablist", { name: "Seções da conexão" }).getByRole("tab");
    await expect(tabs).toHaveText(["Geral", "Acesso", "Terminal", "Túneis", "Logs"]);
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
    const height = (await dlg.boundingBox())!.height;
    for (const name of ["Acesso", "Terminal", "Túneis", "Logs", "Geral"]) {
      await dlg.getByRole("tab", { name }).click();
      await expect(dlg.getByRole("tabpanel")).toHaveCount(1);
      expect(Math.abs((await dlg.boundingBox())!.height - height)).toBeLessThan(2);
      expect(await dlg.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    }
    // Geral: nome, pasta, protocolo, host, descrição e cor
    await expect(dlg.getByLabel("Nome")).toBeVisible();
    await expect(dlg.getByLabel("Pasta")).toBeVisible();
    await expect(dlg.getByLabel("Descrição")).toBeVisible();
  });

  await scenario("edição da conexão: um erro de validação leva até a aba do campo", async (page) => {
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Nova conexão aqui" }).click();
    const dlg = page.locator(".modal").first();
    await dlg.getByLabel("Nome").fill("sem-usuario");
    await dlg.getByLabel("Host", { exact: true }).fill("10.0.0.9");
    await dlg.getByRole("tab", { name: "Logs" }).click(); // longe do campo com problema
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(dlg.getByRole("tab", { name: "Acesso" })).toHaveAttribute("aria-selected", "true");
    await expect(dlg).toContainText("Informe o usuário");
  });

  await scenario("logs: ligados por padrão; o indicador REC mostra o arquivo e abre a pasta da conexão", async (page) => {
    await openSession(page, "web-01");
    await expect(rec(page)).toBeVisible();
    await expect(rec(page)).toHaveAttribute("title", /\/logs\/web-01\/.*\.log/);
    await rec(page).click();
    await expect.poll(() => mock<{ op: string; connId: string }[]>(page, "logOps")).toEqual([{ op: "open", connId: "web-01" }]);
    const files = await mock<{ conn: string; format: string }[]>(page, "logFiles");
    expect(files).toMatchObject([{ conn: "web-01", format: "text" }]);
  });

  await scenario("logs: Preferências liga/desliga, escolhe o formato e a pasta (e guarda)", async (page) => {
    const prefs = await openPrefsDlg(page);
    await expect(prefs.getByLabel("Gravar cada sessão em um arquivo de log")).toBeChecked(); // padrão ligado
    await expect(prefs.getByRole("radio", { name: "Legível" })).toHaveAttribute("aria-checked", "true");
    await prefs.getByRole("radio", { name: "Bruto" }).click();
    await expect.poll(async () => (await disk(page)).settings).toMatchObject({ log_format: "raw" });
    await prefs.getByRole("button", { name: "Escolher…" }).click();
    await answerPicker(page, "/home/usuario/Documentos");
    await expect(prefs.getByLabel("Pasta dos logs")).toHaveValue("/home/usuario/Documentos");
    await prefs.getByRole("button", { name: "Usar a pasta padrão" }).click();
    await expect(prefs.getByLabel("Pasta dos logs")).toHaveValue(/ssh-remote\/logs/);
    await page.keyboard.press("Escape");
    await openSession(page, "web-01");
    await expect(rec(page)).toHaveAttribute("title", /\.raw\.log/); // o formato escolhido vale para a sessão nova
    await prefs.getByLabel("Gravar cada sessão em um arquivo de log").uncheck().catch(() => undefined);
  });

  await scenario("logs: desligar nas Preferências não grava as sessões novas (e a escolha persiste)", async (page) => {
    const prefs = await openPrefsDlg(page);
    await prefs.getByLabel("Gravar cada sessão em um arquivo de log").uncheck();
    await expect.poll(async () => (await disk(page)).settings).toMatchObject({ session_log: false });
    await expect(prefs.getByRole("radiogroup", { name: "Formato do log" })).toHaveCount(0); // os detalhes somem
    await page.keyboard.press("Escape");
    await openSession(page, "web-01");
    await expect(rec(page)).toHaveCount(0);
    expect(await mock<unknown[]>(page, "logFiles")).toEqual([]);
    await page.reload();
    await ready(page);
    const again = await openPrefsDlg(page);
    await expect(again.getByLabel("Gravar cada sessão em um arquivo de log")).not.toBeChecked();
  });

  await scenario("logs: a conexão escolhe o contrário do global, o formato e a limpeza (e guarda)", async (page) => {
    const dlg = await editConn(page, "web-01", "Logs");
    await expect(dlg.getByLabel("Log da sessão")).toHaveValue(""); // usa o global
    await dlg.getByLabel("Log da sessão").selectOption("off");
    await expect(dlg.getByLabel("Formato do log")).toHaveCount(0); // sem log, sem detalhes
    await dlg.getByLabel("Log da sessão").selectOption("on");
    await dlg.getByLabel("Formato do log").selectOption("raw");
    await dlg.getByLabel(/Limpar logs antigos/).check();
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => find((await disk(page)).roots, (n) => n.id === "web-01")).toMatchObject({ session_log: true, log_format: "raw", log_cleanup: true });
    await openSession(page, "web-01");
    await expect(rec(page)).toHaveAttribute("title", /\.raw\.log/);
    // outra conexão: "Não gravar" vence o global ligado
    const d2 = await editConn(page, "web-02", "Logs");
    await d2.getByLabel("Log da sessão").selectOption("off");
    await d2.getByRole("button", { name: "Salvar" }).click();
    await openSession(page, "web-02");
    await expect(page.locator(".dv-tab", { hasText: "web-02" })).toBeVisible();
    await expect(rec(page)).toHaveCount(0); // a aba ativa é a da web-02, sem log
    await page.locator(".dv-tab", { hasText: "web-01" }).click();
    await expect(rec(page)).toBeVisible(); // e a da web-01 segue gravando
  });

  await scenario("logs: o REC de uma conexão desligada não aparece mesmo com o global ligado", async (page) => {
    const d = await editConn(page, "web-02", "Logs");
    await d.getByLabel("Log da sessão").selectOption("off");
    await d.getByRole("button", { name: "Salvar" }).click();
    await openSession(page, "web-02");
    await expect(rec(page)).toHaveCount(0);
  });

  await scenario("logs: Apagar todos pede confirmação e mostra quantos arquivos e quanto ocupam", async (page) => {
    await mock(page, "seedLogs", [
      { conn: "web-01", folder: "web-01", path: "/l/web-01/a.log", format: "text", size: 3 * 1024 * 1024 },
      { conn: "web-02", folder: "web-02", path: "/l/web-02/b.log", format: "text", size: 1024 * 1024 },
    ]);
    const prefs = await openPrefsDlg(page);
    await expect(prefs).toContainText("2 arquivos, 4 MB");
    await prefs.getByRole("button", { name: "Apagar todos…" }).click();
    await expect(dialog(page)).toContainText("2");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(prefs).toContainText("2 arquivos");
    await prefs.getByRole("button", { name: "Apagar todos…" }).click();
    await dialog(page).getByRole("button", { name: "Apagar logs" }).click();
    await expect(prefs).toContainText("Nenhum log ainda.");
    await expect(prefs.getByRole("button", { name: "Apagar todos…" })).toBeDisabled();
  });

  // ---- janela separada (pop-out, experimental) ----
  async function popOut(page: Page) {
    const [popup] = await Promise.all([page.waitForEvent("popup"), page.getByRole("button", { name: "Abrir em janela separada" }).first().click()]);
    await popup.waitForLoadState();
    await expect(popup.locator(".dv-tab").first()).toBeVisible();
    return popup;
  }
  const mainTabs = (page: Page) => page.locator(".dv-tab");

  await scenario("janela separada: o grupo sai da janela principal e o terminal funciona na nova janela", async (page) => {
    await openSession(page, "web-01");
    const popup = await popOut(page);
    expect(new URL(popup.url()).pathname).toBe("/popout.html"); // só a página em branco do app
    await expect(popup.locator(".dv-tab", { hasText: "web-01" })).toBeVisible();
    await expect(mainTabs(page)).toHaveCount(0); // saiu da janela principal
    await expect(page.locator(".empty").first()).toBeVisible(); // a principal volta ao estado vazio
    await expect(popup.locator(".xterm-rows")).toContainText(":~$");
    await popup.locator(".xterm").click();
    await popup.keyboard.type("whoami", { delay: 10 });
    await popup.keyboard.press("Enter");
    await expect(popup.locator(".xterm-rows")).toContainText("deploy"); // a digitação chega à sessão, que continua viva
    await popup.close({ runBeforeUnload: true });
  });

  await scenario("janela separada: os botões e atalhos do painel funcionam dentro dela", async (page) => {
    await openSession(page, "web-01");
    const popup = await popOut(page);
    await popup.getByRole("button", { name: "Duplicar sessão" }).click(); // o React da janela principal atende cliques da filha
    await expect(popup.locator(".dv-tab", { hasText: "web-01" })).toHaveCount(2);
    await popup.locator(".dv-tab", { hasText: "web-01" }).first().click({ button: "right" });
    await expect(popup.getByRole("menuitem")).toHaveText(["Renomear", "Duplicar", "Fechar"]);
    await popup.keyboard.press("Escape");
    await popup.close({ runBeforeUnload: true });
  });

  await scenario("janela separada: fechar a janela devolve as abas à janela principal, com as sessões vivas", async (page) => {
    await openSession(page, "web-01");
    const popup = await popOut(page);
    await popup.getByRole("button", { name: "Duplicar sessão" }).click();
    await expect(popup.locator(".dv-tab")).toHaveCount(2);
    await popup.close({ runBeforeUnload: true });
    await expect(mainTabs(page)).toHaveCount(2); // as duas voltaram
    await expect(page.locator(".xterm-rows").last()).toContainText(":~$"); // e a sessão continua conectada
    await page.locator(".xterm").last().click();
    await page.keyboard.type("hostname", { delay: 10 });
    await page.keyboard.press("Enter");
    await expect(page.locator(".xterm-rows").last()).toContainText("web-01");
  });

  await scenario("janela separada: o botão Devolver traz o grupo de volta", async (page) => {
    await openSession(page, "web-01");
    const popup = await popOut(page);
    await popup.getByRole("button", { name: "Devolver à janela principal" }).click();
    await expect(mainTabs(page)).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Abrir em janela separada" })).toBeVisible(); // o botão voltou a oferecer abrir
    await expect.poll(() => popup.isClosed()).toBe(true); // e a janela separada some (não fica vazia aberta)
  });

  await scenario("janela separada: devolver um painel de arquivos fecha a janela separada", async (page) => {
    await openFiles(page);
    const popup = await popOut(page);
    await expect(popup.getByRole("grid", { name: "Arquivos" })).toBeVisible();
    await popup.getByRole("button", { name: "Devolver à janela principal" }).click();
    await expect(mainTabs(page)).toHaveCount(1);
    await expect(files(page)).toBeVisible();
    await expect.poll(() => popup.isClosed()).toBe(true);
  });

  await scenario("janela separada: leva só a aba ativa; as outras ficam na janela principal", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "web-02"); // as duas no mesmo grupo; a ativa é web-02
    const popup = await popOut(page);
    await expect(popup.locator(".dv-tab")).toHaveCount(1);
    await expect(popup.locator(".dv-tab")).toContainText("web-02");
    await expect(mainTabs(page)).toHaveCount(1);
    await expect(mainTabs(page)).toContainText("web-01");
    await popup.getByRole("button", { name: "Devolver à janela principal" }).click();
    await expect(mainTabs(page)).toHaveCount(2);
  });

  await scenario("janela separada: conexão nova abre na janela principal, não na separada", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "web-02");
    const popup = await popOut(page); // a aba web-02 sai; o grupo ativo agora é o da janela separada
    await treeRow(page, "db-01").dblclick();
    await expect(mainTabs(page)).toHaveCount(2); // web-01 e db-01
    await expect(mainTabs(page).filter({ hasText: "db-01" })).toHaveCount(1);
    await expect(popup.locator(".dv-tab")).toHaveCount(1); // a separada continua só com web-02
  });

  await scenario("janela separada: conexão nova também volta para a principal quando ela ficou sem nenhum grupo", async (page) => {
    await openSession(page, "web-01");
    const popup = await popOut(page); // a principal fica vazia
    await expect(mainTabs(page)).toHaveCount(0);
    await treeRow(page, "web-02").dblclick();
    await expect(mainTabs(page)).toHaveCount(1);
    await expect(mainTabs(page)).toContainText("web-02");
    await expect(popup.locator(".dv-tab")).toHaveCount(1);
  });

  await scenario("painel flutuante: destaca só a aba ativa e a conexão nova entra na grade, não no flutuante", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "web-02");
    await page.getByTitle("Destacar como painel flutuante").click();
    await expect(page.locator(".dv-resize-container")).toHaveCount(1);
    await expect(page.locator(".dv-resize-container .dv-tab")).toHaveCount(1);
    await expect(page.locator(".dv-resize-container .dv-tab")).toContainText("web-02");
    await treeRow(page, "db-01").dblclick();
    await expect(page.locator(".dv-resize-container .dv-tab")).toHaveCount(1); // o flutuante não ganhou aba
    await expect(page.locator(".dv-tab", { hasText: "db-01" })).toHaveCount(1);
    await expect(page.locator(".dv-resize-container .dv-tab", { hasText: "db-01" })).toHaveCount(0);
  });

  await scenario("janela separada: o layout salvo não guarda a janela (ela não sobrevive a reiniciar)", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "web-02");
    const popup = await popOut(page); // leva o grupo da aba ativa
    await page.waitForTimeout(1800); // autosave do layout
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem("__mock_state__") ?? "{}").workspace ?? null) as { popoutGroups?: unknown[]; panels?: Record<string, unknown> } | null;
    expect(saved?.popoutGroups ?? []).toEqual([]);
    expect(Object.keys(saved?.panels ?? {}).length).toBeLessThan(2); // os painéis da janela separada não entram
    await popup.close({ runBeforeUnload: true });
  });

  await scenario("janela separada: redimensionar a janela filha reajusta o terminal", async (page) => {
    await openSession(page, "web-01");
    const popup = await popOut(page);
    await popup.setViewportSize({ width: 1000, height: 700 });
    const rows = () => popup.locator(".xterm-rows > div").count();
    await expect.poll(rows).toBeGreaterThan(20);
    const big = await rows();
    await popup.setViewportSize({ width: 700, height: 360 });
    await expect.poll(rows).toBeLessThan(big); // o terminal acompanhou o tamanho da janela
    await popup.close({ runBeforeUnload: true });
  });

  await scenario("janela separada: nasce no tema atual e acompanha a troca de tema", async (page) => {
    await openSession(page, "web-01");
    await page.getByRole("button", { name: "Alternar tema" }).click(); // claro
    await expect.poll(() => themeOf(page)).toBe("light");
    const popup = await popOut(page);
    const popupTheme = () => popup.evaluate(() => document.documentElement.dataset.theme);
    await expect.poll(popupTheme).toBe("light"); // já nasce no tema atual
    // O contêiner da janela separada usa as cores do app (a barra de abas não fica no cinza padrão do dockview).
    const tabsBg = () => popup.locator(".dv-tabs-and-actions-container").first().evaluate((e) => getComputedStyle(e).backgroundColor);
    await expect(popup.locator("#dv-popout-window")).toHaveClass(/dockview-theme-sshr/);
    await expect.poll(tabsBg).toBe("rgb(255, 255, 255)"); // --surface do tema claro
    await page.getByRole("button", { name: "Alternar tema" }).click(); // volta ao escuro com a janela aberta
    await expect.poll(popupTheme).toBe("dark");
    await expect.poll(tabsBg).toBe("rgb(15, 22, 38)"); // --surface do tema escuro
    await popup.close({ runBeforeUnload: true });
  });

  await scenario("janela separada: o terminal repinta ao voltar para a janela principal (não fica em branco)", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click();
    await page.keyboard.type("hostname", { delay: 10 });
    await page.keyboard.press("Enter");
    await expect(page.locator(".xterm-rows").last()).toContainText("web-01");
    const popup = await popOut(page);
    await expect(popup.locator(".xterm-rows")).toContainText("hostname");
    await popup.close({ runBeforeUnload: true });
    await expect(page.locator(".xterm-rows").last()).toContainText("hostname"); // o histórico está lá de novo
  });

  await scenario("janela separada: os atalhos de teclado também funcionam com o foco nela", async (page) => {
    await openSession(page, "web-01");
    const popup = await popOut(page);
    await popup.locator(".xterm").click();
    await popup.keyboard.press("Control+Shift+F");
    await expect(popup.getByRole("search", { name: "Buscar no terminal" })).toBeVisible(); // a busca abre na janela filha
    await popup.keyboard.type("Alpine");
    await expect(popup.getByRole("search")).toContainText("de 3");
    await popup.keyboard.press("Escape");
    await popup.locator(".xterm").click();
    await popup.keyboard.press("Control+Shift+D"); // duplicar sessão
    await expect(popup.locator(".dv-tab", { hasText: "web-01" })).toHaveCount(2);
    // As teclas de programas de terminal continuam livres.
    await popup.keyboard.press("Control+f");
    await expect(popup.getByRole("search")).toHaveCount(0);
    await popup.close({ runBeforeUnload: true });
  });

  // ---- assistente de comandos (histórico, texto cinza e autocompletar), tudo no cliente ----
  const ghost = (page: Page) => page.locator(".cmd-ghost");
  const choices = (page: Page) => page.locator(".assist-list");
  const note = (page: Page) => page.locator(".assist-note");

  const termText = (page: Page) => page.locator(".xterm-rows").last();
  const setAssist = async (page: Page, label: RegExp) => {
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    await page.getByRole("dialog", { name: "Preferências" }).getByRole("radio", { name: label }).check();
    await page.keyboard.press("Escape");
  };
  /** Digita uma linha completa (e Enter) no terminal ativo. */
  const run = async (page: Page, line: string) => {
    await page.locator(".xterm").last().click();
    await page.keyboard.type(line, { delay: 8 });
    await page.keyboard.press("Enter");
    await expect(termText(page)).toContainText(":~$");
  };
  const typeOnly = async (page: Page, text: string) => {
    await page.locator(".xterm").last().click();
    await page.keyboard.type(text, { delay: 8 });
  };
  const promptLine = async (page: Page) => (await termLines(page)).filter((l) => l.includes(":~$")).at(-1) ?? "";
  const savedHistory = (page: Page) => page.evaluate(() => JSON.parse(sessionStorage.getItem("__mock_state__") ?? "{}").history ?? null) as Promise<Record<string, { c: string }[]> | null>;

  await scenario("assistente: lembra o que você digita e sugere o complemento em cinza; → completa sem executar", async (page) => {
    await openSession(page, "web-01");
    await run(page, "uptime");
    await run(page, "ls");
    await typeOnly(page, "u");
    await expect(ghost(page)).toHaveAttribute("data-ghost", "ptime"); // o complemento do comando mais recente com "u"
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => promptLine(page)).toContain("web-01:~$ uptime"); // completou a linha...
    await expect(ghost(page)).toHaveCount(0);
    const runs = () => termLines(page).then((ls) => ls.filter((l) => l.includes("load average")).length);
    expect(await runs()).toBe(1); // ...mas não executou
    await page.keyboard.press("Enter");
    await expect.poll(runs).toBe(2);
  });

  await scenario("assistente: a sugestão em cinza nunca é executada sozinha (Enter manda só o que foi digitado)", async (page) => {
    await openSession(page, "web-01");
    await run(page, "uptime");
    await typeOnly(page, "u");
    await expect(ghost(page)).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(termText(page)).toContainText("sh: u: not found"); // rodou "u", não "uptime"
    expect((await termLines(page)).filter((l) => l.includes("load average")).length).toBe(1);
  });

  await scenario("assistente: ↑ e ↓ são do terminal: nunca abrem lista, nunca são interceptados e não geram aviso", async (page) => {
    await openSession(page, "web-01");
    for (const c of ["echo um", "echo dois"]) await run(page, c);
    await typeOnly(page, "echo");
    await expect(ghost(page)).toHaveCount(1);
    await page.keyboard.press("ArrowUp");
    await expect(choices(page)).toHaveCount(0);
    await expect(note(page)).toHaveCount(0);
    await expect.poll(() => promptLine(page)).toContain("[A"); // a seta chegou ao terminal (o simulador a mostra como texto)
    await page.keyboard.press("ArrowDown");
    await expect(choices(page)).toHaveCount(0);
    await expect.poll(() => promptLine(page)).toContain("[B");
  });

  await scenario("assistente: sem prefixo digitado, ↑ é do shell (a lista não aparece)", async (page) => {
    await openSession(page, "web-01");
    await run(page, "echo um");
    await page.locator(".xterm").last().click();
    await page.keyboard.press("ArrowUp");
    await expect(choices(page)).toHaveCount(0);
    await expect(ghost(page)).toHaveCount(0);
  });

  await scenario("assistente: um Esc sozinho não pausa a linha (apagar e digitar de novo continua funcionando)", async (page) => {
    await openSession(page, "web-01");
    await run(page, "echo status");
    await typeOnly(page, "echo s");
    await page.keyboard.press("Escape"); // um Esc sozinho (o que o usuário apertou ao apagar e recomeçar)
    for (let k = 0; k < 6; k++) await page.keyboard.press("Backspace");
    await page.keyboard.type("echo s", { delay: 15 });
    await expect(ghost(page)).toHaveAttribute("data-ghost", "tatus"); // a referência da linha não se perdeu
    await page.keyboard.press("Control+Space");
    await expect(page.getByRole("listbox", { name: "Autocompletar comandos" })).toBeVisible();
    await expect(note(page)).toHaveCount(0);
  });

  await scenario("assistente: depois de Tab (ou setas) o app relê a linha pela tela e volta a sugerir sozinho", async (page) => {
    await openSession(page, "web-01");
    await run(page, "echo status");
    await typeOnly(page, "echo s");
    await expect(ghost(page)).toHaveAttribute("data-ghost", "tatus");
    await page.keyboard.press("Tab"); // o app não vê o que o shell fez com o Tab...
    await expect(ghost(page)).toHaveAttribute("data-ghost", "tatus"); // ...mas relê a linha na tela e segue sugerindo
    await page.keyboard.press("Control+Space");
    await expect(page.getByRole("listbox", { name: "Autocompletar comandos" })).toBeVisible();
    await expect(note(page)).toHaveCount(0);
  });

  await scenario("assistente: Tab que completa o comando (o app não vê) → o texto cinza se ajusta ao que a tela mostra", async (page) => {
    await openSession(page, "web-01");
    await run(page, "echo um");
    await typeOnly(page, "ech");
    await expect(ghost(page)).toHaveAttribute("data-ghost", "o um");
    await page.keyboard.press("Tab"); // o shell completa para «echo » (com o espaço)
    await expect.poll(() => promptLine(page)).toMatch(/web-01:~\$ echo$/);
    await expect(ghost(page)).toHaveAttribute("data-ghost", "um"); // não mais «o um»: o app releu a linha
    await page.keyboard.press("ArrowRight"); // → completa só o que falta
    await expect.poll(() => promptLine(page)).toContain("echo um");
    expect(await promptLine(page)).not.toContain("echo  um"); // sem espaço duplicado
  });

  await scenario("assistente: Alt+tecla (Esc, b junto) perde o controle, e a releitura pela tela recupera a linha", async (page) => {
    await openSession(page, "web-01");
    await run(page, "echo um");
    await typeOnly(page, "ech");
    await page.keyboard.press("Alt+b");
    await page.keyboard.press("Backspace"); // tira o «b» que o simulador escreveu (um shell de verdade moveria o cursor)
    await expect(ghost(page)).toHaveAttribute("data-ghost", "o um");
  });

  await scenario("assistente: a linha relida da tela serve para sugerir, mas não é gravada no histórico", async (page) => {
    await openSession(page, "web-01");
    await typeOnly(page, "echo ol");
    await page.keyboard.press("Tab"); // perde o controle; a linha passa a vir da tela
    await page.keyboard.type("a", { delay: 15 });
    await page.keyboard.press("Enter");
    await page.waitForTimeout(2200);
    expect(JSON.stringify(await savedHistory(page))).not.toContain("echo ola"); // linha editada: não vira histórico
  });

  await scenario("assistente: editar a linha com setas ou Tab a torna não confiável (sem sugestão e sem gravar)", async (page) => {
    await openSession(page, "web-01");
    await run(page, "echo um");
    await typeOnly(page, "ech");
    await expect(ghost(page)).toHaveCount(1);
    await page.keyboard.press("ArrowLeft"); // o app não sabe onde ficou o cursor do shell
    await expect(ghost(page)).toHaveCount(0);
    await page.keyboard.type("x");
    await page.keyboard.press("Enter");
    await expect(termText(page)).toContainText(":~$");
    await typeOnly(page, "ech");
    expect(await ghost(page).count()).toBe(1);
    await expect(ghost(page)).toHaveAttribute("data-ghost", "o um"); // só "echo um" foi lembrado; a linha editada, não
  });

  await scenario("assistente: segredos e linhas com espaço no início nunca são lembrados", async (page) => {
    await openSession(page, "web-01");
    for (const c of ["export API_TOKEN=abc123", "curl -u admin:s3nha http://x", " ls escondido", "mysql -u root -pSegredo"]) await run(page, c);
    for (const prefix of ["export", "curl", "mysql"]) {
      await typeOnly(page, prefix);
      await expect(ghost(page)).toHaveCount(0);
      for (let k = 0; k < prefix.length; k++) await page.keyboard.press("Backspace"); // o simulador não limpa a linha no Ctrl+C
    }
    await typeOnly(page, "ls");
    await expect(ghost(page)).toHaveCount(0); // " ls escondido" não entrou
    await page.waitForTimeout(2000); // o salvamento tem atraso de 1,5 s
    const saved = JSON.stringify(await savedHistory(page));
    for (const secret of ["abc123", "s3nha", "Segredo", "escondido"]) expect(saved).not.toContain(secret);
  });

  await scenario("assistente: o que se digita num pedido de senha (sem eco) não é lembrado nem sugerido", async (page) => {
    await openSession(page, "web-01");
    await run(page, "askpass");
    await expect(termText(page)).toContainText("Password:");
    await page.locator(".xterm").last().click();
    await page.keyboard.type("hunter2", { delay: 8 });
    await expect(ghost(page)).toHaveCount(0);
    await page.keyboard.press("Enter");
    await expect(termText(page)).toContainText("ok");
    await typeOnly(page, "h");
    await expect(ghost(page)).toHaveCount(0); // "hunter2" não virou sugestão
    await page.waitForTimeout(2000);
    expect(JSON.stringify(await savedHistory(page))).not.toContain("hunter2");
  });

  await scenario("assistente: o histórico da conexão não aparece em outra (a menos que o escopo seja global)", async (page) => {
    await openSession(page, "web-01");
    await run(page, "uptime");
    await openSession(page, "web-02");
    await typeOnly(page, "u");
    await expect(ghost(page)).toHaveCount(0); // outra conexão: sem sugestão
    await page.keyboard.press("Backspace");
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    await page.getByRole("dialog", { name: "Preferências" }).getByLabel("Histórico usado nas sugestões").selectOption("global");
    await page.keyboard.press("Escape");
    await typeOnly(page, "u");
    await expect(ghost(page)).toHaveAttribute("data-ghost", "ptime"); // agora vem do histórico global
  });

  await scenario("assistente: guardado neste computador, o histórico sobrevive a reiniciar o app", async (page) => {
    await openSession(page, "web-01");
    await run(page, "uptime");
    await expect.poll(async () => JSON.stringify(await savedHistory(page)), { timeout: 8000 }).toContain("uptime");
    await page.reload();
    await ready(page);
    await openSession(page, "web-01");
    await typeOnly(page, "u");
    await expect(ghost(page)).toHaveAttribute("data-ghost", "ptime");
  });

  await scenario("assistente: 'só enquanto aberto' não grava em disco e 'desligado' não sugere nem lembra", async (page) => {
    await setAssist(page, /Só enquanto o aplicativo/);
    await openSession(page, "web-01");
    await run(page, "uptime");
    await typeOnly(page, "u");
    await expect(ghost(page)).toHaveAttribute("data-ghost", "ptime"); // funciona na memória
    await page.waitForTimeout(2200);
    expect(await savedHistory(page)).toBeNull(); // nada no disco
    await page.keyboard.press("Backspace");
    await setAssist(page, /Desligado/);
    await typeOnly(page, "u");
    await expect(ghost(page)).toHaveCount(0);
    await page.keyboard.press("Backspace");
    await run(page, "pwd");
    await page.waitForTimeout(2200);
    expect(await savedHistory(page)).toBeNull();
  });

  await scenario("assistente: Apagar histórico pede confirmação, limpa a memória e o disco", async (page) => {
    await openSession(page, "web-01");
    await run(page, "uptime");
    await expect.poll(async () => JSON.stringify(await savedHistory(page)), { timeout: 8000 }).toContain("uptime");
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    await expect(prefs).toContainText("1 comando lembrado");
    await prefs.getByRole("button", { name: "Apagar histórico" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar" }).click(); // pede confirmação: cancelar não apaga
    await expect(prefs).toContainText("1 comando lembrado");
    await prefs.getByRole("button", { name: "Apagar histórico" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Apagar" }).click();
    await expect(prefs).toContainText("Nenhum comando lembrado");
    expect(await savedHistory(page)).toBeNull();
    await page.keyboard.press("Escape");
    await typeOnly(page, "u");
    await expect(ghost(page)).toHaveCount(0);
  });

  await scenario("assistente: completar com → também vale para as sessões em transmissão", async (page) => {
    await openGrid(page);
    await startBroadcast(page, ["db-01"]);
    await typeIn(page, "web-01", "echo ola"); // roda nas duas e entra no histórico da web-01
    await expect(paneText(page, "web-02")).toContainText("ola");
    await paneOf(page, "web-01").locator(".xterm").click();
    await page.keyboard.type("ech", { delay: 8 });
    await expect(page.locator(".cmd-ghost").first()).toHaveAttribute("data-ghost", "o ola");
    await page.keyboard.press("ArrowRight");
    const lastPrompt = async (name: string) => (await paneText(page, name).evaluate((el) => [...el.children].map((r) => (r.textContent ?? "").replace(/\u00a0/g, " ")).filter((l) => l.includes(":~$")).at(-1))) ?? "";
    await expect.poll(() => lastPrompt("web-01")).toMatch(/echo ola\s*$/);
    await expect.poll(() => lastPrompt("web-02")).toMatch(/echo ola\s*$/); // o complemento foi enviado também à outra sessão
    await expect.poll(() => lastPrompt("db-01")).not.toContain("echo"); // a que ficou de fora não recebeu nada
  });

  await scenario("assistente: Preferências mostra o padrão (lembrar, por conexão) e o aviso de privacidade", async (page) => {
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    const prefs = page.getByRole("dialog", { name: "Preferências" });
    await expect(prefs.getByRole("radio", { name: /Lembrar neste computador/ })).toBeChecked();
    await expect(prefs.getByLabel("Histórico usado nas sugestões")).toHaveValue("connection");
    await expect(prefs).toContainText("nunca escreve nada no servidor");
  });

  // ---- assistente: prompts enfeitados e explicação quando ele não age ----
  const setPrompt = (page: Page, p: string) => page.evaluate((v) => (window as unknown as { __mock: { behavior(id: string, b: object): void } }).__mock.behavior("web-01", { prompt: v }), p);
  /** Abre web-01 (com o prompt já configurado) e espera o prompt aparecer. */
  const openWithPrompt = async (page: Page, mark: string) => {
    await treeRow(page, "web-01").dblclick();
    await expect(page.locator(".dv-tab", { hasText: "web-01" }).first()).toBeVisible();
    await expect(termText(page)).toContainText(mark);
  };
  const runWith = async (page: Page, line: string, promptMark: string) => {
    await page.locator(".xterm").last().click();
    await page.keyboard.type(line, { delay: 8 });
    await page.keyboard.press("Enter");
    await expect(termText(page)).toContainText(promptMark);
  };

  await scenario("assistente: reconhece prompts enfeitados (oh-my-zsh, git, venv), não só os que terminam em $", async (page) => {
    for (const prompt of ["➜  ~ ", "➜  projeto git:(main) ✗ ", "(venv) ana@pc:~/src ", "[root@srv ~]# "]) {
      await setPrompt(page, prompt);
      const mark = prompt.trim().split(/\s+/)[0];
      await openWithPrompt(page, mark);
      await runWith(page, "uptime", mark);
      await typeOnly(page, "u");
      await expect(ghost(page), prompt).toHaveAttribute("data-ghost", "ptime");
      await page.keyboard.press("Backspace");
      await page.locator(".dv-tab", { hasText: "web-01" }).first().click({ button: "middle" }); // fecha (a confirmação aparece: segue)
      await page.getByRole("alertdialog").getByRole("button", { name: "Fechar sessão" }).click();
      await expect(page.locator(".dv-tab")).toHaveCount(0);
    }
  });

  await scenario("assistente: prompts de pergunta ou de REPL não são tratados como shell", async (page) => {
    await setPrompt(page, ">>> ");
    await openWithPrompt(page, ">>>");
    await typeOnly(page, "print");
    await expect(ghost(page)).toHaveCount(0);
    await page.keyboard.press("Control+Space");
    await expect(note(page)).toContainText("não parece o de um shell");
    await expect(note(page)).toContainText(">>>"); // mostra o prompt que ele leu, para ajudar a diagnosticar
  });

  await scenario("assistente: Ctrl+Espaço com algo digitado e sem histórico explica o motivo", async (page) => {
    await openSession(page, "web-01");
    await typeOnly(page, "xyz");
    await page.keyboard.press("Control+Space");
    await expect(note(page)).toContainText("Nenhum comando lembrado começa com «xyz»");
    await expect(note(page)).toContainText("o histórico do servidor não é lido");
    await expect(choices(page)).toHaveCount(0);
    await page.keyboard.type("a"); // digitar dispensa a dica
    await expect(note(page)).toHaveCount(0);
  });

  await scenario("assistente: ↑ numa linha vazia é do shell e não mostra dica nenhuma", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click();
    await page.keyboard.press("ArrowUp");
    await expect(note(page)).toHaveCount(0);
    await expect(choices(page)).toHaveCount(0);
  });

  // ---- autocompletar com Ctrl+Espaço (U22) ----
  const T0 = Date.now();
  const GIT_HISTORY = {
    "web-01": [
      { c: "git status", n: 3, t: T0 - 3 * 3600_000 },
      { c: "git show", n: 1, t: T0 - 60_000 },
    ],
    "web-02": [{ c: "git status", n: 1, t: T0 - 2 * 3600_000 }],
    "db-01": [{ c: "git stash", n: 2, t: T0 - 600_000 }],
  };
  const withGit = { history: GIT_HISTORY };
  const complete = (page: Page) => page.getByRole("listbox", { name: "Autocompletar comandos" });
  const completeItems = (page: Page) => complete(page).locator('[role="option"] code').allTextContents();
  const termInput = async (page: Page, text: string) => {
    await page.locator(".xterm").last().click();
    await page.keyboard.type(text, { delay: 15 });
  };
  const lastPrompt = async (page: Page) => (await termLines(page)).filter((l) => l.includes("web-01:~$")).at(-1) ?? "";

  await scenario("autocompletar: Ctrl+Espaço lista os comandos de TODAS as conexões, agrupados pelo comando", async (page) => {
    await openSession(page, "web-01");
    await termInput(page, "git s");
    await page.keyboard.press("Control+Space");
    await expect(complete(page)).toBeVisible();
    expect(await completeItems(page)).toEqual(["git show", "git stash", "git status"]); // mais recentes primeiro
    await expect(complete(page).locator('[role="option"]', { hasText: "git status" })).toContainText("web-01, web-02 · 4×"); // um item só, com o uso somado
    await expect(complete(page).locator('[role="option"]', { hasText: "git stash" })).toContainText("db-01 · 2×"); // de outra conexão
    await expect(complete(page)).toContainText("Mais recentes");
    await expect(ghost(page)).toHaveAttribute("data-ghost", "how"); // o texto cinza segue o item escolhido
  }, withGit);

  await scenario("autocompletar: Ctrl+Espaço de novo alterna entre «mais recentes» e «mais usados» e a escolha é guardada", async (page) => {
    await openSession(page, "web-01");
    await termInput(page, "git s");
    await page.keyboard.press("Control+Space");
    await page.keyboard.press("Control+Space");
    await expect(complete(page)).toContainText("Mais usados");
    expect(await completeItems(page)).toEqual(["git status", "git stash", "git show"]);
    await expect.poll(async () => (await disk(page)).settings).toMatchObject({ command_sort: "frequent" });
    await page.keyboard.press("Control+Space");
    await expect(complete(page)).toContainText("Mais recentes");
    expect(await completeItems(page)).toEqual(["git show", "git stash", "git status"]);
    await expect.poll(async () => (await disk(page)).settings).toMatchObject({ command_sort: "recent" });
  }, withGit);

  await scenario("autocompletar: Enter completa o item escolhido sem executar", async (page) => {
    await openSession(page, "web-01");
    await termInput(page, "git s");
    await page.keyboard.press("Control+Space");
    await page.keyboard.press("ArrowDown"); // git stash
    await page.keyboard.press("Enter");
    await expect(complete(page)).toHaveCount(0);
    await expect.poll(() => lastPrompt(page)).toContain("git stash");
    await page.waitForTimeout(300);
    const lines = await termLines(page);
    expect(lines.filter((l) => l.includes("git stash")).length).toBe(1); // só a linha digitada: nada rodou (a saída de um comando repetiria o prompt)
    expect(await lastPrompt(page)).toContain("git stash"); // continua no prompt, esperando o Enter do usuário
  }, withGit);

  await scenario("autocompletar: Tab e → também completam; Esc fecha sem mexer na linha", async (page) => {
    await openSession(page, "web-01");
    await termInput(page, "git s");
    await page.keyboard.press("Control+Space");
    await page.keyboard.press("Escape");
    await expect(complete(page)).toHaveCount(0);
    expect(await lastPrompt(page)).toContain("git s");
    expect(await lastPrompt(page)).not.toContain("git sh");
    await page.keyboard.press("Control+Space");
    await page.keyboard.press("Tab");
    await expect.poll(() => lastPrompt(page)).toContain("git show");
    await page.keyboard.press("Control+C"); // limpa a linha
    await termInput(page, "git sta");
    await page.keyboard.press("Control+Space");
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => lastPrompt(page)).toMatch(/git sta(tus|sh)/);
  }, withGit);

  await scenario("autocompletar: a lista se refina enquanto você digita e amplia com Backspace", async (page) => {
    await openSession(page, "web-01");
    await termInput(page, "git s");
    await page.keyboard.press("Control+Space");
    expect(await completeItems(page)).toHaveLength(3);
    await page.keyboard.type("t", { delay: 15 });
    await page.keyboard.type("a", { delay: 15 });
    await page.keyboard.type("s", { delay: 15 });
    await expect.poll(() => completeItems(page)).toEqual(["git stash"]); // "git stas"
    await page.keyboard.press("Backspace");
    await expect.poll(() => completeItems(page)).toEqual(["git stash", "git status"]); // "git sta"
    await page.keyboard.type("x", { delay: 15 }); // "git stax": nada combina
    await expect(complete(page)).toHaveCount(0); // a lista fecha sozinha
  }, withGit);

  await scenario("autocompletar: com a linha vazia lista os comandos recentes e completa o comando inteiro", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click();
    await page.keyboard.press("Control+Space");
    await expect(complete(page)).toBeVisible();
    expect((await completeItems(page))[0]).toBe("git show");
    await page.keyboard.press("Enter");
    await expect.poll(() => lastPrompt(page)).toContain("git show");
  }, withGit);

  await scenario("autocompletar: sem nenhum comando que combine, explica em vez de abrir a lista", async (page) => {
    await openSession(page, "web-01");
    await termInput(page, "zzz");
    await page.keyboard.press("Control+Space");
    await expect(complete(page)).toHaveCount(0);
    await expect(note(page)).toContainText("Nenhum comando lembrado começa com «zzz»");
  }, withGit);

  await scenario("autocompletar: «Mais usados primeiro» nas Preferências vale para o texto cinza e para a lista", async (page) => {
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    await page.getByLabel("Ordem das sugestões e do autocompletar").selectOption("frequent");
    await page.keyboard.press("Escape");
    await openSession(page, "web-01");
    await termInput(page, "git s");
    await expect(ghost(page)).toHaveAttribute("data-ghost", "tatus"); // o mais usado (4×), não o mais recente
    await page.keyboard.press("Control+Space");
    await expect(complete(page)).toContainText("Mais usados");
    expect((await completeItems(page))[0]).toBe("git status");
  }, withGit);

  await scenario("autocompletar: comandos fixados vêm primeiro nos dois modos", async (page) => {
    await openSession(page, "web-01");
    await termInput(page, "git s");
    await page.keyboard.press("Control+Space");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    await page.getByRole("button", { name: "Gerenciar comandos…" }).click();
    await cmdDlg(page).getByRole("button", { name: "Fixar git stash" }).click();
    await cmdDlg(page).getByRole("button", { name: "Fechar" }).click();
    await page.keyboard.press("Escape");
    await page.locator(".xterm").last().click();
    await page.keyboard.press("Control+Space");
    expect((await completeItems(page))[0]).toBe("git stash");
    await page.keyboard.press("Control+Space"); // mais usados
    expect((await completeItems(page))[0]).toBe("git stash");
  }, withGit);

  await scenario("autocompletar: com o assistente desligado o Ctrl+Espaço não faz nada (vai ao terminal)", async (page) => {
    await page.getByRole("button", { name: "Preferências" }).click();
    await page.getByRole("tab", { name: "Assistente de comandos" }).click();
    await page.getByRole("radio", { name: /Desligado/ }).check();
    await page.keyboard.press("Escape");
    await openSession(page, "web-01");
    await termInput(page, "git s");
    await page.keyboard.press("Control+Space");
    await expect(complete(page)).toHaveCount(0);
    await expect(note(page)).toHaveCount(0);
  }, withGit);

  await scenario("autocompletar: o aviso aparece só quando a linha não pode ser relida (pedido de senha)", async (page) => {
    await openSession(page, "web-01");
    await run(page, "askpass");
    await expect(termText(page)).toContainText("Password:");
    await page.locator(".xterm").last().click();
    await page.keyboard.type("segre", { delay: 15 });
    await page.keyboard.press("Control+Space");
    await expect(complete(page)).toHaveCount(0);
    await expect(note(page)).toContainText("resposta a um pedido de senha");
  }, withGit);

  // ---- túneis (port forwarding) ----
  const savedForwards = async (page: Page, id: string) => (find((await disk(page)).roots, (n) => n.id === id) as { forwards?: unknown[] }).forwards ?? [];
  const addTunnel = async (dlg: ReturnType<Page["locator"]>, i: number, kind: "Local" | "SOCKS5" | "Remoto", port: string, host = "", dest = "", bindHost = "") => {
    await dlg.getByRole("button", { name: "Adicionar túnel" }).click();
    const row = dlg.getByRole("group", { name: `Túnel ${i}` });
    await row.getByLabel("Tipo do túnel").selectOption(kind === "Local" ? "local" : kind === "Remoto" ? "remote" : "dynamic");
    if (kind === "Remoto" && bindHost) await row.getByLabel("Endereço de escuta no servidor").fill(bindHost);
    await row.getByLabel(kind === "Remoto" ? "Porta no servidor" : "Porta local").fill(port);
    if (kind !== "SOCKS5") { await row.getByLabel("Host de destino").fill(host); await row.getByLabel("Porta de destino").fill(dest); }
  };

  await scenario("túneis: salva local e SOCKS5 na conexão e o selo mostra quantos estão escutando", async (page) => {
    const dlg = await editConn(page, "web-01", "Túneis");
    await addTunnel(dlg, 1, "Local", "8080", "db.interno", "5432");
    await addTunnel(dlg, 2, "SOCKS5", "1080");
    await addTunnel(dlg, 3, "Local", "22", "x", "1"); // o mock simula porta ocupada
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (await savedForwards(page, "web-01")).length).toBe(3);
    expect((await savedForwards(page, "web-01"))[0]).toMatchObject({ kind: "local", bind_port: 8080, dest_host: "db.interno", dest_port: 5432 });
    await openSession(page, "web-01");
    const badge = page.locator(".fwd-badge");
    await expect(badge).toHaveText(/2\/3/);
    await expect(badge).toHaveClass(/bad/);
    await expect(badge).toHaveAttribute("title", /8080 → db\.interno:5432/);
    await expect(badge).toHaveAttribute("title", /Address already in use/);
  });

  await scenario("túneis: o selo abre a lista; fechar e reabrir um túnel atualiza o estado e o selo", async (page) => {
    const dlg = await editConn(page, "web-01", "Túneis");
    await addTunnel(dlg, 1, "Local", "8080", "db.interno", "5432");
    await addTunnel(dlg, 2, "SOCKS5", "1080");
    await addTunnel(dlg, 3, "Local", "22", "x", "1"); // porta «ocupada» no simulador
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (await savedForwards(page, "web-01")).length).toBe(3);
    await openSession(page, "web-01");
    const badge = page.locator(".fwd-badge");
    await expect(badge).toHaveText(/2\/3/);
    await badge.click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    await expect(panel.locator("li")).toHaveCount(3);
    await expect(panel.locator("li").nth(0)).toHaveAttribute("data-state", "ok");
    await expect(panel.locator("li").nth(2)).toHaveAttribute("data-state", "error");
    await expect(panel.locator("li").nth(2)).toContainText("Address already in use");
    await expect(panel.getByRole("button", { name: /Fechar o túnel/ })).toHaveCount(2);
    // fechar o primeiro: vira «Fechado», o selo conta 1/3 e o botão passa a reabrir
    await panel.getByRole("button", { name: "Fechar o túnel 127.0.0.1:8080 → db.interno:5432" }).click();
    await expect(panel.locator("li").nth(0)).toHaveAttribute("data-state", "closed");
    await expect(panel.locator("li").nth(0)).toContainText("Fechado");
    await expect(badge).toHaveText(/1\/3/);
    expect((await mock<{ op: string; index: number }[]>(page, "tunnelOps")).map((o) => `${o.op}:${o.index}`)).toEqual(["close:0"]);
    await panel.getByRole("button", { name: "Reabrir o túnel 127.0.0.1:8080 → db.interno:5432" }).click();
    await expect(panel.locator("li").nth(0)).toHaveAttribute("data-state", "ok");
    await expect(badge).toHaveText(/2\/3/);
    // reabrir o que falhou com a porta ainda ocupada mantém o erro
    await panel.getByRole("button", { name: /Reabrir o túnel 127\.0\.0\.1:22/ }).click();
    await expect(panel.locator("li").nth(2)).toHaveAttribute("data-state", "error");
    // Esc fecha a lista
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });

  await scenario("túneis avulsos: abre pelo menu do terminal (sem túneis salvos), valida o formulário e some o erro ao corrigir", async (page) => {
    await openSession(page, "web-01");
    await expect(page.locator(".fwd-badge")).toHaveCount(0); // sem túneis salvos não há selo
    await page.locator(".xterm").last().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Túneis desta sessão…" }).click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    await expect(panel).toContainText("Nenhum túnel aberto");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.getByRole("alert")).toContainText("porta neste computador");
    await panel.getByLabel("Porta neste computador").fill("8080");
    await expect(panel.getByRole("alert")).toHaveCount(0); // digitar limpa o aviso
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.getByRole("alert")).toContainText("endereço do serviço");
    await panel.getByLabel("Endereço do serviço").fill("db.interno");
    await panel.getByLabel("Porta do serviço").fill("70000");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.getByRole("alert")).toContainText("porta do serviço");
    expect(await mock<unknown[]>(page, "tunnelOps")).toEqual([]); // nada foi aberto com o formulário inválido
  });

  await scenario("túneis avulsos: abre local e SOCKS5, aparecem como avulsos, porta repetida é recusada e fechar/reabrir funciona", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Túneis desta sessão…" }).click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    await panel.getByLabel("Porta neste computador").fill("8080");
    await panel.getByLabel("Endereço do serviço").fill("db.interno");
    await panel.getByLabel("Porta do serviço").fill("5432");
    await panel.getByLabel("Porta do serviço").press("Enter"); // Enter também abre
    await expect(panel.locator("li")).toHaveCount(1);
    await expect(panel.locator("li").first()).toContainText("127.0.0.1:8080 → db.interno:5432");
    await expect(panel.locator("li").first()).toContainText("avulso (só esta sessão)");
    await expect(panel.locator("li").first()).toHaveAttribute("data-state", "ok");
    await expect(page.locator(".fwd-badge")).toHaveText(/1\/1/); // o selo aparece com o primeiro túnel
    await expect(panel.getByLabel("Porta neste computador")).toHaveValue(""); // o formulário zera
    await panel.getByLabel("Tipo do novo túnel").selectOption("dynamic");
    await expect(panel.getByLabel("Endereço do serviço")).toHaveCount(0);
    await panel.getByLabel("Porta neste computador").fill("8080"); // já usada por outro túnel da sessão
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.getByRole("alert")).toContainText("já é usada por outro túnel");
    await panel.getByLabel("Porta neste computador").fill("1080");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.locator("li")).toHaveCount(2);
    await expect(panel.locator("li").nth(1)).toContainText("SOCKS5 em 127.0.0.1:1080");
    // porta ocupada de verdade (o simulador trata a 22 assim): a lista mostra o erro e o selo fica vermelho
    await panel.getByLabel("Porta neste computador").fill("22");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.locator("li").nth(2)).toHaveAttribute("data-state", "error");
    await expect(page.locator(".fwd-badge")).toHaveClass(/bad/);
    // fechar o primeiro libera a porta 8080 para um novo
    await panel.getByRole("button", { name: /Fechar o túnel 127\.0\.0\.1:8080/ }).click();
    await expect(panel.locator("li").first()).toHaveAttribute("data-state", "closed");
    await panel.getByLabel("Porta neste computador").fill("8080");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.locator("li")).toHaveCount(4);
    expect((await mock<{ op: string }[]>(page, "tunnelOps")).map((o) => o.op)).toEqual(["open", "open", "open", "close", "open"]);
    // nada disso foi gravado na conexão
    expect(await savedForwards(page, "web-01")).toEqual([]);
  });

  await scenario("túneis avulsos: «Salvar» grava o túnel na conexão (uma vez) e o diálogo da conexão passa a mostrá-lo", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Túneis desta sessão…" }).click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    await panel.getByLabel("Tipo do novo túnel").selectOption("dynamic");
    await panel.getByLabel("Porta neste computador").fill("1080");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await panel.getByRole("button", { name: /Salvar na conexão o túnel SOCKS5/ }).click();
    await expect.poll(async () => (await savedForwards(page, "web-01")).length).toBe(1);
    expect((await savedForwards(page, "web-01"))[0]).toMatchObject({ kind: "dynamic", bind_port: 1080 });
    await expect(panel.locator("li").first()).toContainText("já salvo na conexão");
    await expect(panel.getByRole("button", { name: /Salvar na conexão/ })).toHaveCount(0); // não salva duas vezes
    await page.keyboard.press("Escape");
    const dlg = await editConn(page, "web-01", "Túneis");
    await expect(dlg.getByRole("group", { name: "Túnel 1" })).toBeVisible();
  });

  await scenario("túnel remoto: o cadastro explica e avisa; o salvo começa FECHADO e só abre quando o usuário pede", async (page) => {
    const dlg = await editConn(page, "web-01", "Túneis");
    await addTunnel(dlg, 1, "Remoto", "9000", "localhost", "3000");
    await addTunnel(dlg, 2, "Local", "8080", "db.interno", "5432");
    const card = dlg.getByRole("group", { name: "Túnel 1" });
    await expect(card).toContainText("Porta no servidor");
    await expect(card).toContainText("Endereço de escuta no servidor");
    await expect(card).toContainText("Destino neste computador");
    await expect(card.locator(".fwd-sum")).toContainText("no servidor");
    await expect(card.locator(".fwd-sum")).toContainText("não abre sozinho");
    await expect(card.locator(".fwd-sum")).toContainText("GatewayPorts");
    await expect(card.getByRole("note")).toContainText("alcança");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (await savedForwards(page, "web-01")).length).toBe(2);
    expect((await savedForwards(page, "web-01"))[0]).toMatchObject({ kind: "remote", bind_port: 9000, dest_host: "localhost", dest_port: 3000 });
    await openSession(page, "web-01");
    const badge = page.locator(".fwd-badge");
    await expect(badge).toHaveText(/1\/2/); // só o local escuta; o remoto ficou fechado
    await badge.click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    const row = panel.locator("li").first();
    await expect(row).toContainText("servidor 127.0.0.1:9000 → localhost:3000");
    await expect(row).toHaveAttribute("data-state", "closed");
    await expect(row).toContainText("abre só quando você pedir");
    expect(await mock<unknown[]>(page, "tunnelOps")).toEqual([]); // nada foi pedido ao servidor sozinho
    // destino local (localhost): abre sem perguntar
    await panel.getByRole("button", { name: /Abrir o túnel servidor 127\.0\.0\.1:9000/ }).click();
    await expect(row).toHaveAttribute("data-state", "ok");
    await expect(row).toContainText("Escutando no servidor");
    await expect(badge).toHaveText(/2\/2/);
  });

  await scenario("túnel remoto: escuta em 0.0.0.0 grava o bind_host e pede confirmação ao abrir", async (page) => {
    const dlg = await editConn(page, "web-01", "Túneis");
    await addTunnel(dlg, 1, "Remoto", "9090", "localhost", "3000", "0.0.0.0");
    const card = dlg.getByRole("group", { name: "Túnel 1" });
    await expect(card.locator(".fwd-sum")).toContainText("0.0.0.0:9090");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (await savedForwards(page, "web-01")).length).toBe(1);
    expect((await savedForwards(page, "web-01"))[0]).toMatchObject({ kind: "remote", bind_port: 9090, bind_host: "0.0.0.0", dest_host: "localhost", dest_port: 3000 });
    await openSession(page, "web-01");
    await page.locator(".fwd-badge").click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    await expect(panel.locator("li").first()).toContainText("servidor 0.0.0.0:9090 → localhost:3000");
    await panel.getByRole("button", { name: /Abrir o túnel servidor 0\.0\.0\.0:9090/ }).click();
    const ask = page.getByRole("alertdialog", { name: "Abrir túnel remoto?" });
    await expect(ask).toContainText("0.0.0.0:9090");
    await ask.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.locator("li").first()).toHaveAttribute("data-state", "ok");
  });

  await scenario("túnel remoto: endereço de escuta inválido é recusado ao salvar e no formulário avulso; o aviso diz que sem GatewayPorts a escuta é só localhost", async (page) => {
    const dlg = await editConn(page, "web-01", "Túneis");
    await addTunnel(dlg, 1, "Remoto", "9000", "localhost", "3000", "0.0.0.0; rm");
    await expect(dlg.getByRole("group", { name: "Túnel 1" }).locator(".fwd-sum")).toContainText("escuta só em localhost");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(dlg.locator(".error")).toContainText("endereço de escuta é inválido");
    expect(await savedForwards(page, "web-01")).toEqual([]);
    await dlg.getByRole("button", { name: "Cancelar" }).click();
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Túneis desta sessão…" }).click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    await panel.getByLabel("Tipo do novo túnel").selectOption("remote");
    await panel.getByLabel("Endereço de escuta no servidor").fill("a b");
    await panel.getByLabel("Porta no servidor").fill("9000");
    await panel.getByLabel("Destino neste computador").fill("localhost");
    await panel.getByLabel("Porta do destino").fill("3000");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.getByRole("alert")).toContainText("endereço de escuta");
    expect(await mock<unknown[]>(page, "tunnelOps")).toEqual([]);
  });

  await scenario("túnel remoto: IP de escuta que o servidor ignora (GatewayPorts) é detectado, o túnel não fica aberto e o motivo aparece", async (page) => {
    const dlg = await editConn(page, "web-01", "Túneis");
    await addTunnel(dlg, 1, "Remoto", "9090", "localhost", "3000", "10.0.0.5");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (await savedForwards(page, "web-01")).length).toBe(1);
    await openSession(page, "web-01");
    await page.locator(".fwd-badge").click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    await panel.getByRole("button", { name: /Abrir o túnel servidor 10\.0\.0\.5:9090/ }).click();
    const ask = page.getByRole("alertdialog", { name: "Abrir túnel remoto?" });
    await ask.getByRole("button", { name: "Abrir túnel" }).click();
    const row = panel.locator("li").first();
    await expect(row).toHaveAttribute("data-state", "error");
    await expect(row).toContainText("GatewayPorts");
    await expect(row).toContainText("10.0.0.5:9090");
  });

  await scenario("túnel remoto: destino fora deste computador pede confirmação (recusar não abre) e porta ocupada no servidor mostra o erro", async (page) => {
    const dlg = await editConn(page, "web-01", "Túneis");
    await addTunnel(dlg, 1, "Remoto", "9000", "192.168.0.10", "3000");
    await addTunnel(dlg, 2, "Remoto", "22", "localhost", "3000"); // o simulador: o servidor recusa a porta 22
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (await savedForwards(page, "web-01")).length).toBe(2);
    await openSession(page, "web-01");
    await page.locator(".fwd-badge").click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    await panel.getByRole("button", { name: /Abrir o túnel servidor 127\.0\.0\.1:9000/ }).click();
    const ask = page.getByRole("alertdialog", { name: "Abrir túnel remoto?" });
    await expect(ask).toContainText("192.168.0.10:3000");
    await ask.getByRole("button", { name: "Cancelar" }).click();
    await expect(panel.locator("li").first()).toHaveAttribute("data-state", "closed");
    expect(await mock<unknown[]>(page, "tunnelOps")).toEqual([]);
    await panel.getByRole("button", { name: /Abrir o túnel servidor 127\.0\.0\.1:9000/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.locator("li").first()).toHaveAttribute("data-state", "ok");
    // o servidor recusa a porta 22
    await panel.getByRole("button", { name: /Abrir o túnel servidor 127\.0\.0\.1:22/ }).click(); // destino localhost: sem pergunta
    await expect(panel.locator("li").nth(1)).toHaveAttribute("data-state", "error");
    await expect(panel.locator("li").nth(1)).toContainText("servidor recusou");
  });

  await scenario("túnel remoto avulso: formulário próprio, confirmação fora do localhost e porta do servidor separada da local", async (page) => {
    await openSession(page, "web-01");
    await page.locator(".xterm").last().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Túneis desta sessão…" }).click();
    const panel = page.getByRole("dialog", { name: "Túneis da sessão" });
    // um local na 9000 daqui
    await panel.getByLabel("Porta neste computador").fill("9000");
    await panel.getByLabel("Endereço do serviço").fill("db.interno");
    await panel.getByLabel("Porta do serviço").fill("5432");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.locator("li")).toHaveCount(1);
    // remoto: rótulos próprios e aviso; a 9000 do SERVIDOR é outro espaço, então é aceita
    await panel.getByLabel("Tipo do novo túnel").selectOption("remote");
    await expect(panel.getByRole("note")).toContainText("alcançar o destino");
    await expect(panel.getByLabel("Endereço de escuta no servidor")).toBeVisible();
    await panel.getByLabel("Porta no servidor").fill("9000");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.getByRole("alert")).toContainText("destino");
    await panel.getByLabel("Destino neste computador").fill("10.0.0.5");
    await panel.getByLabel("Porta do destino").fill("8000");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await page.getByRole("alertdialog", { name: "Abrir túnel remoto?" }).getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.locator("li")).toHaveCount(2);
    await expect(panel.locator("li").nth(1)).toContainText("servidor 127.0.0.1:9000 → 10.0.0.5:8000");
    await expect(panel.locator("li").nth(1)).toHaveAttribute("data-state", "ok");
    // dois remotos na mesma porta do servidor: recusado no formulário
    await panel.getByLabel("Porta no servidor").fill("9000");
    await panel.getByLabel("Destino neste computador").fill("localhost");
    await panel.getByLabel("Porta do destino").fill("1");
    await panel.getByRole("button", { name: "Abrir túnel" }).click();
    await expect(panel.getByRole("alert")).toContainText("servidor já é usada");
  });

  await scenario("túneis: os campos têm rótulo claro, o endereço cabe o que se digita e o resumo mostra o caminho", async (page) => {
    const dlg = await editConn(page, "web-01", "Túneis");
    await addTunnel(dlg, 1, "Local", "5433", "banco-de-dados.interno.empresa.com.br", "5432");
    const card = dlg.getByRole("group", { name: "Túnel 1" });
    await expect(card).toContainText("Endereço do serviço, como o servidor o enxerga");
    await expect(card).toContainText("Porta neste computador");
    await expect(card).toContainText("Porta do serviço");
    const host = card.getByLabel("Host de destino");
    expect((await host.boundingBox())!.width).toBeGreaterThan(250); // largura inteira do cartão, não um campo minúsculo
    expect(await host.evaluate((e) => (e as HTMLInputElement).scrollWidth <= (e as HTMLInputElement).clientWidth + 1)).toBe(true); // o texto digitado aparece inteiro
    await expect(card.locator(".fwd-sum")).toContainText("127.0.0.1:5433");
    await expect(card.locator(".fwd-sum")).toContainText("banco-de-dados.interno.empresa.com.br:5432");
    await card.getByLabel("Tipo do túnel").selectOption("dynamic");
    await expect(card.getByLabel("Host de destino")).toHaveCount(0);
    await expect(card.locator(".fwd-sum")).toContainText("proxy SOCKS5");
  });

  // ---- terminal local ----
  await scenario("conexão WSL: cria escolhendo a distribuição, sem acesso nem túneis, abre sem cofre e grava o log da conexão", async (page) => {
    await page.getByTitle("Nova conexão", { exact: false }).first().click();
    const dlg = page.locator(".modal").first();
    await dlg.getByLabel("Nome").fill("ubuntu-wsl");
    await dlg.getByLabel("Protocolo").selectOption("wsl");
    // o host vira a distribuição (a padrão primeiro) e as abas de acesso e túneis somem
    await expect(dlg.getByLabel("Distribuição do WSL")).toHaveValue("Ubuntu");
    await expect(dlg.getByRole("tab", { name: "Acesso" })).toHaveCount(0);
    await expect(dlg.getByRole("tab", { name: "Túneis" })).toHaveCount(0);
    await dlg.getByLabel("Distribuição do WSL").selectOption("Debian");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(dlg).toBeHidden();
    const saved = find((await disk(page)).roots, (n) => n.name === "ubuntu-wsl") as unknown as { protocol: string; host: string; forwards?: unknown[]; jump_host: unknown };
    expect(saved).toMatchObject({ protocol: "wsl", host: "Debian", jump_host: null });
    expect(saved.forwards ?? []).toEqual([]);
    await expect(treeRow(page, "ubuntu-wsl").locator(".badge")).toHaveText("WSL");
    // abre com dois cliques: sem pedir o cofre, mesmo bloqueado
    await openSession(page, "ubuntu-wsl");
    await expect(page.locator(".xterm-rows").last()).toContainText("$");
    const logs = await mock<{ conn: string; folder: string }[]>(page, "logFiles");
    expect(logs.map((l) => l.folder)).toEqual(["ubuntu-wsl"]);
    // menu do terminal: sem túneis, mas com arquivos desta conexão
    await page.locator(".xterm").last().click({ button: "right" });
    const items = (await page.getByRole("menuitem").allInnerTexts()).map((t) => t.trim());
    expect(items).not.toContain("Túneis desta sessão…");
    expect(items).toContain("Abrir arquivos desta conexão");
    await page.keyboard.press("Escape");
    // editar de novo mostra o WSL e a distribuição
    await treeRow(page, "ubuntu-wsl").hover();
    await treeRow(page, "ubuntu-wsl").getByTitle("Editar").click();
    const edit = page.locator(".modal").first();
    await expect(edit.getByLabel("Distribuição do WSL")).toHaveValue("Debian");
    await edit.getByRole("button", { name: "Cancelar" }).click();
  });

  await scenario("conexão WSL: sem WSL (Linux, macOS ou desativado) a opção não aparece no cadastro", async (page) => {
    await mock(page, "setWsl", { available: false, distros: [], note: "o WSL só existe no Windows" });
    await page.getByTitle("Nova conexão", { exact: false }).first().click();
    const dlg = page.locator(".modal").first();
    const opts = await dlg.getByLabel("Protocolo").locator("option").allInnerTexts();
    expect(opts.some((o) => o.includes("WSL"))).toBe(false);
    await dlg.getByRole("button", { name: "Cancelar" }).click();
  });

  await scenario("terminal local: o botão abre um shell sem conexão salva, grava o log e o menu mostra só o que vale", async (page) => {
    const btn = page.getByRole("button", { name: "Shell local (bash)", exact: true });
    await expect(btn).toBeVisible();
    await btn.click();
    const rows = page.locator(".xterm-rows").last();
    await expect(rows).toContainText("$");
    await expect(page.locator(".dv-default-tab").filter({ hasText: "Shell local (bash)" })).toHaveCount(1);
    const files = await mock<{ conn: string; folder: string }[]>(page, "logFiles");
    expect(files.map((f) => [f.conn, f.folder])).toEqual([["local:shell", "Terminal local"]]);
    // digita e o shell responde (o mock ecoa a linha)
    await page.locator(".xterm").last().click();
    await page.keyboard.type("ls");
    await expect(rows).toContainText("ls");
    // menu do terminal: sem duplicar, túneis, arquivos remotos nem mouse por conexão
    await page.locator(".xterm").last().click({ button: "right" });
    const items = (await page.getByRole("menuitem").allInnerTexts()).map((t) => t.trim());
    expect(items.some((t) => t.startsWith("Copiar"))).toBe(true);
    expect(items.some((t) => t.startsWith("Buscar no terminal"))).toBe(true);
    for (const banned of ["Duplicar sessão", "Túneis desta sessão…", "Abrir arquivos desta conexão"]) expect(items).not.toContain(banned);
    await page.keyboard.press("Escape");
    // um segundo clique abre outra aba independente
    await btn.click();
    await expect(page.locator(".dv-default-tab").filter({ hasText: "Shell local (bash)" })).toHaveCount(2);
  });

  await scenario("túneis: sem túneis não há selo; remover tira da conexão", async (page) => {
    const dlg = await editConn(page, "web-01", "Túneis");
    await addTunnel(dlg, 1, "SOCKS5", "1080");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (await savedForwards(page, "web-01")).length).toBe(1);
    const again = await editConn(page, "web-01", "Túneis");
    await again.getByRole("button", { name: "Remover túnel 1" }).click();
    await again.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (await savedForwards(page, "web-01")).length).toBe(0);
    await openSession(page, "web-01");
    await expect(page.locator(".xterm").last()).toBeVisible();
    await expect(page.locator(".fwd-badge")).toHaveCount(0);
  });

  await scenario("túneis: dado incompleto leva à aba Túneis e explica", async (page) => {
    const dlg = await editConn(page, "web-01");
    await dlg.getByRole("tab", { name: "Túneis" }).click();
    await addTunnel(dlg, 1, "Local", "8080", "", "5432");
    await dlg.getByRole("tab", { name: "Geral" }).click();
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(dlg.getByRole("tab", { name: "Túneis" })).toHaveAttribute("aria-selected", "true");
    await expect(dlg.locator(".error")).toContainText("host de destino");
    expect(await savedForwards(page, "web-01")).toHaveLength(0);
  });

  await scenario("WSL nos arquivos: a distribuição aparece como origem, abre nos dois painéis com caminhos Linux, copia e muda permissões pela distro", async (page) => {
    await page.getByTitle("Nova conexão", { exact: false }).first().click();
    const dlg = page.locator(".modal").first();
    await dlg.getByLabel("Nome").fill("dev-wsl");
    await dlg.getByLabel("Protocolo").selectOption("wsl");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect(dlg).toBeHidden();
    await rowMenu(page, "dev-wsl");
    await page.getByRole("menuitem", { name: "Abrir arquivos (WSL)" }).click();
    // a lista simples não existe para a distro: abre direto nos dois painéis
    await expect(viewSwitch(page).getByRole("radio", { name: "Lista" })).toBeDisabled();
    await expect(viewSwitch(page).getByRole("radio", { name: "Dois painéis" })).toHaveAttribute("aria-checked", "true");
    await expect(sourceOf(page, "left")).toHaveValue("local");
    await expect(sourceOf(page, "right").locator("option:checked")).toHaveText("dev-wsl (WSL: Ubuntu)");
    // sem cofre, sem SFTP: lê a distro e mostra caminhos Linux, sem a coluna de permissões preenchida
    expect(await pnames(page, "right")).toEqual(["projeto", "script.sh"]);
    await expect(pane(page, "right").getByLabel("Caminho")).toHaveValue("/home/dev");
    expect(await mock<unknown[]>(page, "sessions")).toEqual([]);
    // copia daqui para a distro e a lista da distro passa a ter o arquivo
    await prow(page, "left", "notas-local.txt").click();
    await page.keyboard.press("F5");
    await expect(prow(page, "right", "notas-local.txt")).toBeVisible();
    // permissões: roda pela distro (o log do mock registra o chmod com a origem wsl:)
    await prow(page, "right", "script.sh").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Editar" })).toHaveCount(0); // sem edição remota (não é SFTP)
    await page.getByRole("menuitem", { name: "Permissões…" }).click();
    const d = page.getByRole("dialog", { name: "Permissões" });
    await d.getByLabel("Valor octal").fill("755");
    await d.getByRole("button", { name: "Aplicar" }).click();
    const chmods = async () => (await mock<{ op: string }[]>(page, "sftpLog")).filter((x) => x.op === "chmod");
    await expect.poll(async () => (await chmods()).length).toBe(1);
    expect(await chmods()).toEqual([{ op: "chmod", ep: "wsl:Ubuntu", path: "/home/dev/script.sh", mode: 0o755, recursive: false }]);
  });

  // ---- sincronização por pasta compartilhada ----
  const syncTab = async (page: Page) => { await openPrefs(page); await prefs(page).getByRole("tab", { name: "Sincronização" }).click(); };
  const syncOnDisk = async (page: Page) => (await disk(page)).sync;

  await scenario("sincronização: ligar exige pasta e senha, guarda a configuração e mostra a pasta", async (page) => {
    await syncTab(page);
    const dlg = prefs(page);
    const enable = dlg.getByRole("button", { name: "Ligar sincronização" });
    await expect(enable).toBeDisabled();
    await dlg.getByRole("button", { name: "Escolher…" }).click();
    await answerPicker(page, "/home/usuario/Downloads");
    await expect(dlg.getByLabel("Pasta de sincronização")).toHaveValue("/home/usuario/Downloads");
    await expect(enable).toBeDisabled(); // falta a senha
    await dlg.getByLabel("Senha de sincronização").fill("segredo-sync");
    await enable.click();
    await expect(dlg.getByText("Ainda não sincronizou.")).toBeVisible();
    await expect(dlg.getByLabel("Pasta de sincronização")).toHaveValue("/home/usuario/Downloads");
    expect((await syncOnDisk(page))?.dir).toBe("/home/usuario/Downloads");
    // a senha digitada não fica na tela nem volta a aparecer
    await expect(dlg.getByLabel("Senha de sincronização")).toHaveCount(0);
  });

  await scenario("sincronização: sincronizar agora traz o que veio de outra máquina e lista as decisões automáticas", async (page) => {
    await syncTab(page);
    const dlg = prefs(page);
    await dlg.getByRole("button", { name: "Escolher…" }).click();
    await answerPicker(page, "/home/usuario/Downloads");
    await dlg.getByLabel("Senha de sincronização").fill("segredo-sync");
    await dlg.getByRole("button", { name: "Ligar sincronização" }).click();
    await expect(dlg.getByRole("button", { name: "Sincronizar agora" })).toBeVisible();
    await page.evaluate(() => (window as unknown as { __mock: { syncIncoming(c: unknown[], k: string[]): void } }).__mock.syncIncoming(
      [{ kind: "connection", id: "sync-db", name: "banco-vindo-da-nuvem", host: "10.9.9.9", port: 22, user: "dba", protocol: "ssh2", startup_script: "echo oi" }],
      ["«web-01» foi alterada nas duas máquinas: ficou a versão daqui e a da outra máquina virou «web-01 (outra máquina)»"],
    ));
    await dlg.getByRole("button", { name: "Sincronizar agora" }).click();
    const report = dlg.getByRole("status", { name: "Resultado da sincronização" });
    await expect(report).toContainText("1 item novo veio de outra máquina");
    await expect(report).toContainText("enviados para a pasta compartilhada");
    await expect(report).toContainText("1 script de inicialização veio de outra máquina");
    await expect(report).toContainText("outra máquina)»");
    await expect(dlg.getByText(/Última sincronização: \d{2}\/\d{2}\/\d{4}/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(treeRow(page, "banco-vindo-da-nuvem")).toBeVisible(); // a árvore foi recarregada
  });

  await scenario("sincronização: sem nada novo diz que tudo estava igual; desligar pede confirmação e não apaga conexões", async (page) => {
    await syncTab(page);
    const dlg = prefs(page);
    await dlg.getByRole("button", { name: "Escolher…" }).click();
    await answerPicker(page, "/home/usuario/Downloads");
    await dlg.getByLabel("Senha de sincronização").fill("segredo-sync");
    await dlg.getByRole("button", { name: "Ligar sincronização" }).click();
    await dlg.getByRole("button", { name: "Sincronizar agora" }).click();
    await expect(dlg.getByRole("status", { name: "Resultado da sincronização" })).not.toContainText("veio");
    await dlg.getByRole("button", { name: "Desligar…" }).click();
    await page.getByRole("button", { name: "Desligar", exact: true }).click();
    await expect(dlg.getByRole("button", { name: "Ligar sincronização" })).toBeVisible();
    expect(await syncOnDisk(page)).toBeFalsy();
    expect(JSON.stringify((await disk(page)).roots)).toContain("web-01");
  });

  await scenario("alternar entre abas mantém a rolagem do terminal (no fim, ou onde o usuário deixou)", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "db-01");
    await tabs(page, "web-01").first().click();
    const out = page.locator(".xterm-rows").last();
    for (let i = 0; i < 60; i++) await run(page, `echo linha-${i}`);
    await expect(out).toContainText("linha-59");
    const top = () => page.locator(".xterm-viewport").evaluateAll((els) => {
      const v = els.find((e) => (e as HTMLElement).clientHeight > 0) as HTMLElement;
      return { st: v.scrollTop, max: v.scrollHeight - v.clientHeight };
    });
    // 1) no fim: continua no fim depois de ir e voltar
    for (let i = 0; i < 3; i++) {
      await tabs(page, "db-01").first().click();
      await tabs(page, "web-01").first().click();
    }
    await expect.poll(async () => { const t = await top(); return t.max - t.st; }, { message: "parte 1 (no fim)" }).toBeLessThan(3);
    await expect(out).toContainText("linha-59");
    // 2) rolando para cima: volta exatamente onde estava
    await page.waitForTimeout(400); // deixa a restauração da aba assentar
    await page.locator(".xterm").last().hover();
    await page.mouse.wheel(0, -400);
    await expect.poll(async () => (await top()).st).toBeGreaterThan(0);
    const before = (await top()).st;
    expect(before).toBeLessThan((await top()).max - 3);
    for (let i = 0; i < 3; i++) {
      await tabs(page, "db-01").first().click();
      await tabs(page, "web-01").first().click();
    }
    await page.waitForTimeout(400);
    await expect.poll(async () => Math.abs((await top()).st - before), { message: "parte 2 (posição do usuário)" }).toBeLessThan(16); // o xterm rola de linha em linha
  });

  // ---- script de inicialização a partir de um arquivo .sh ----
  /** Põe um arquivo (qualquer conteúdo) neste computador simulado, para o seletor de arquivos enxergar. */
  const putFile = (page: Page, p: string) => page.evaluate((x) => (window as unknown as { __mock: { setExport(p: string, t: string): void } }).__mock.setExport(x, "x"), p);

  await scenario("script de inicialização: carregar de um arquivo .sh preenche o campo (sem a linha #!) e vale ao salvar", async (page) => {
    await putFile(page, "/home/usuario/inicio.sh");
    const dlg = await editConn(page, "web-01", "Terminal");
    await dlg.locator(".fld", { hasText: "Script de inicialização" }).getByLabel("Herdar da pasta").uncheck().catch(() => undefined);
    await dlg.getByRole("button", { name: "Carregar de um arquivo .sh…" }).click();
    await answerPicker(page, "/home/usuario/inicio.sh");
    await expect(scriptField(dlg)).toHaveValue("cd /var/log\nexport AMBIENTE=teste");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(() => savedScript(page, "web-01")).toBe("cd /var/log\nexport AMBIENTE=teste");
  });

  await scenario("script de inicialização: arquivo ilegível mostra o erro e não mexe no campo", async (page) => {
    await putFile(page, "/home/usuario/falta.sh");
    const dlg = await editConn(page, "web-01", "Terminal");
    await dlg.locator(".fld", { hasText: "Script de inicialização" }).getByLabel("Herdar da pasta").uncheck().catch(() => undefined);
    await scriptField(dlg).fill("echo antes");
    await dlg.getByRole("button", { name: "Carregar de um arquivo .sh…" }).click();
    await answerPicker(page, "/home/usuario/falta.sh");
    await expect(dlg.getByRole("alert")).toContainText("No such file");
    await expect(scriptField(dlg)).toHaveValue("echo antes");
  });

  // ---- exportar/importar os comandos lembrados ----
  await scenario("comandos lembrados: exportar leva só conexões que existem; importar soma, casa por nome e ignora o resto", async (page) => {
    const d = await openManager(page);
    await d.getByRole("button", { name: "Exportar…" }).click();
    await answerPicker(page, "/home/usuario/comandos.json");
    await expect(d).toContainText("5 comandos exportados"); // o da conexão removida não vai
    const file = JSON.parse((await page.evaluate(() => (window as unknown as { __mock: { exported(p: string): string } }).__mock.exported("/home/usuario/comandos.json"))));
    expect(file.format).toBe("ssh-remote-commands");
    expect(Object.keys(file.history).sort()).toEqual(["web-01", "web-02"]);
    // Outra máquina: o mesmo nome com outro id, um comando novo e um segredo que o filtro deve recusar.
    const other = { format: "ssh-remote-commands", version: 1, names: { "id-de-la": "web-01", "id-sem-par": "banco-fantasma" },
      history: { "id-de-la": [{ c: "journalctl -xe", n: 2, t: NOWMS }, { c: "export API_TOKEN=abc123", n: 1, t: NOWMS }], "id-sem-par": [{ c: "ls /fantasma", n: 1, t: NOWMS }] } };
    await page.evaluate((t) => (window as unknown as { __mock: { setExport(p: string, t: string): void } }).__mock.setExport("/home/usuario/de-fora.json", t), JSON.stringify(other));
    await d.getByRole("button", { name: "Importar…" }).click();
    await answerPicker(page, "/home/usuario/de-fora.json");
    await expect(d).toContainText("1 comando novo importados");
    await expect(d).toContainText("banco-fantasma");
    expect(await cmdRows(page)).toContain("journalctl -xe");
    expect(await cmdRows(page)).not.toContain("export API_TOKEN=abc123");
    expect(await cmdRows(page)).not.toContain("ls /fantasma");
  }, withHistory);

  await scenario("comandos lembrados: importar um arquivo que não é do app explica e não muda nada", async (page) => {
    const d = await openManager(page);
    await page.evaluate(() => (window as unknown as { __mock: { setExport(p: string, t: string): void } }).__mock.setExport("/home/usuario/lixo.json", "{\"format\":\"outra-coisa\"}"));
    await d.getByRole("button", { name: "Importar…" }).click();
    await answerPicker(page, "/home/usuario/lixo.json");
    await expect(d).toContainText("não é uma exportação de comandos");
    await expect(d).toContainText("6 comandos");
  }, withHistory);

  // ---- só o que deu certo fica na lista ----
  const savedCmds = async (page: Page) => Object.values(await diskHistory(page)).flat().map((e) => e.c);

  await scenario("histórico: comando que deu erro (não encontrado) não é lembrado; o que funcionou é", async (page) => {
    await openSession(page, "web-01");
    await run(page, "comando-que-nao-existe --x");
    await expect(termText(page)).toContainText("not found");
    await run(page, "echo funcionou");
    await expect(termText(page)).toContainText("funcionou");
    await page.waitForTimeout(1800); // o assistente decide quando a saída termina
    await expect.poll(() => savedCmds(page)).toContain("echo funcionou");
    expect(await savedCmds(page)).not.toContain("comando-que-nao-existe --x");
    // e não sugere o inválido
    await typeOnly(page, "comando");
    await expect(ghost(page)).toHaveCount(0);
  });

  await scenario("autocompletar: Del esquece o comando escolhido em todas as conexões e mantém a lista aberta", async (page) => {
    await openSession(page, "web-01");
    await termInput(page, "git s");
    await page.keyboard.press("Control+Space");
    expect(await completeItems(page)).toEqual(["git show", "git stash", "git status"]);
    await page.keyboard.press("ArrowDown"); // git stash
    await page.keyboard.press("Delete");
    await expect.poll(() => completeItems(page)).toEqual(["git show", "git status"]);
    await expect(complete(page)).toBeVisible();
    await expect(note(page)).toContainText("Removido: git stash");
    await expect(complete(page)).toContainText("Del esquece");
    await expect.poll(async () => (await diskHistory(page))["db-01"] ?? []).toEqual([]); // saiu da conexão onde existia
    // a linha digitada continua intacta
    await page.keyboard.press("Escape");
    await expect.poll(() => lastPrompt(page)).toMatch(/git s$/);
    // apagar o último da lista fecha a lista
    await page.keyboard.press("Control+Space");
    await page.keyboard.press("Delete");
    await page.keyboard.press("Delete");
    await expect(complete(page)).toHaveCount(0);
  }, withGit);

  // ---- ordenar por coluna e buscar digitando (lista de arquivos) ----
  const sortHead = (page: Page, name: string) => files(page).getByRole("columnheader", { name });
  const sortBy = (page: Page, name: string) => sortHead(page, name).getByRole("button").click();
  const selectedNames = (page: Page) => files(page).locator('[role="row"][aria-selected="true"]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.name));

  await scenario("arquivos: ordenar por nome, tamanho e modificado (pastas sempre primeiro; clicar de novo inverte)", async (page) => {
    await openFiles(page);
    expect(await rowNames(page)).toEqual(["app", "atalho", "logs", ".bashrc", "backup.tar.gz", "notas.txt"]); // padrão: nome crescente
    await expect(sortHead(page, "Nome")).toHaveAttribute("aria-sort", "ascending");
    await sortBy(page, "Nome");
    expect(await rowNames(page)).toEqual(["logs", "atalho", "app", "notas.txt", "backup.tar.gz", ".bashrc"]);
    await expect(sortHead(page, "Nome")).toHaveAttribute("aria-sort", "descending");
    await sortBy(page, "Tamanho");
    expect(await rowNames(page)).toEqual(["app", "atalho", "logs", "notas.txt", ".bashrc", "backup.tar.gz"]); // 1,2 KB, 3,7 KB, 48 MB
    await expect(sortHead(page, "Nome")).toHaveAttribute("aria-sort", "none");
    await expect(sortHead(page, "Tamanho")).toHaveAttribute("aria-sort", "ascending");
    await sortBy(page, "Tamanho");
    expect((await rowNames(page)).slice(3)).toEqual(["backup.tar.gz", ".bashrc", "notas.txt"]);
    await sortBy(page, "Modificado");
    expect((await rowNames(page)).slice(3)).toEqual([".bashrc", "backup.tar.gz", "notas.txt"]); // do mais antigo ao mais novo
    await sortBy(page, "Modificado");
    expect((await rowNames(page)).slice(3)).toEqual(["notas.txt", "backup.tar.gz", ".bashrc"]);
  });

  await scenario("arquivos: a ordenação escolhida vale ao abrir outra aba de arquivos", async (page) => {
    await openFiles(page);
    await sortBy(page, "Tamanho");
    await sortBy(page, "Tamanho");
    await openFiles(page, "web-02");
    await expect(sortHead(page, "Tamanho").last()).toHaveAttribute("aria-sort", "descending");
  });

  await scenario("arquivos: digitar o começo do nome seleciona o item (sem diferenciar maiúsculas); a mesma letra passa ao próximo", async (page) => {
    await openFiles(page);
    await fileRow(page, "app").click();
    await page.keyboard.type("n");
    expect(await selectedNames(page)).toEqual(["notas.txt"]);
    await page.waitForTimeout(1100); // pausa: a busca recomeça
    await page.keyboard.type("BA");
    expect(await selectedNames(page)).toEqual(["backup.tar.gz"]); // «ba» não é «.bashrc»
    await page.waitForTimeout(1100);
    await page.keyboard.type("a");
    expect(await selectedNames(page)).toEqual(["app"]); // a lista dá a volta: «a» → app (depois de backup.tar.gz, volta ao começo)
    await page.keyboard.type("a"); // mesma letra de novo: o próximo que começa com «a»
    expect(await selectedNames(page)).toEqual(["atalho"]);
    await page.waitForTimeout(1100);
    await page.keyboard.type("zzz");
    expect(await selectedNames(page)).toEqual(["atalho"]); // nada combina: fica onde estava
    // digitar não dispara os outros atalhos (Delete, F2…) nem abre diálogos
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  await scenario("dois painéis: cada lado ordena pelas colunas e busca digitando", async (page) => {
    await openCommander(page);
    await pane(page, "left").getByRole("columnheader", { name: "Nome" }).getByRole("button").click(); // decrescente
    expect(await pnames(page, "left")).toEqual(["Downloads", "Documentos", ".ssh", "notas-local.txt", "foto.png", "exportacao-mremoteng.xml"]);
    await pane(page, "right").getByRole("columnheader", { name: "Tamanho" }).getByRole("button").click();
    expect((await pnames(page, "right")).slice(-1)).toEqual(["backup.tar.gz"]);
    await prow(page, "left", "Downloads").click();
    await page.keyboard.type("fo");
    await expect(prow(page, "left", "foto.png")).toHaveAttribute("aria-selected", "true");
    await expect(pane(page, "left").getByRole("columnheader", { name: "Nome" })).toHaveAttribute("aria-sort", "descending");
  });

  // ---- permissões (chmod) ----
  const permDlg = (page: Page) => page.getByRole("dialog", { name: "Permissões" });
  const chmodLog = (page: Page) => mock<{ op: string; path: string; mode?: number; recursive?: boolean }[]>(page, "sftpLog").then((l) => l.filter((x) => x.op === "chmod"));

  await scenario("arquivos: Permissões… muda um arquivo pelas caixas e pelo valor octal (e a lista mostra a mudança)", async (page) => {
    await openFiles(page);
    await fileRow(page, "notas.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Permissões…" }).click();
    const d = permDlg(page);
    await expect(d.getByLabel("Valor octal")).toHaveValue("644");
    await d.getByLabel("Dono: executar").check();
    await expect(d.getByLabel("Valor octal")).toHaveValue("744");
    await d.getByLabel("Outros: ler").uncheck();
    await expect(d.getByLabel("Valor octal")).toHaveValue("740");
    await d.getByLabel("Valor octal").fill("600");
    await expect(d.getByLabel("Dono: executar")).not.toBeChecked();
    await expect(d.getByLabel("Grupo: ler")).not.toBeChecked();
    await expect(d.locator(".hint.mono")).toHaveText("rw-------");
    await expect(d.getByLabel("Aplicar também a tudo o que há dentro das pastas")).toHaveCount(0); // só arquivo
    await d.getByRole("button", { name: "Aplicar" }).click();
    await expect(fileRow(page, "notas.txt")).toContainText("rw-------");
    expect(await chmodLog(page)).toEqual([{ op: "chmod", ep: "web-01", path: "/home/deploy/notas.txt", mode: 0o600, recursive: false }]);
  });

  await scenario("arquivos: Permissões… numa pasta oferece aplicar a tudo dentro; valor inválido é recusado", async (page) => {
    await openFiles(page);
    await fileRow(page, "logs").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Permissões…" }).click();
    const d = permDlg(page);
    await d.getByLabel("Valor octal").fill("999");
    await d.getByRole("button", { name: "Aplicar" }).click();
    await expect(d.locator(".error")).toContainText("3 ou 4 dígitos");
    await d.getByLabel("Valor octal").fill("750");
    await d.getByLabel("Aplicar também a tudo o que há dentro das pastas").check();
    await expect(d).toContainText("mesmas");
    await d.getByRole("button", { name: "Aplicar" }).click();
    expect(await chmodLog(page)).toEqual([{ op: "chmod", ep: "web-01", path: "/home/deploy/logs", mode: 0o750, recursive: true }]);
    await fileRow(page, "logs").dblclick();
    await expect(fileRow(page, "access.log")).toContainText("rwxr-x---");
  });

  await scenario("arquivos: Cancelar não altera nada; vários itens recebem o mesmo valor", async (page) => {
    await openFiles(page);
    await fileRow(page, "notas.txt").click();
    await fileRow(page, "backup.tar.gz").click({ modifiers: ["Control"] });
    await fileRow(page, "notas.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Permissões…" }).click();
    await expect(permDlg(page).getByRole("heading")).toHaveText("Permissões de 2 itens");
    await permDlg(page).getByRole("button", { name: "Cancelar" }).click();
    expect(await chmodLog(page)).toEqual([]);
    await fileRow(page, "notas.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Permissões…" }).click();
    await permDlg(page).getByLabel("Valor octal").fill("640");
    await permDlg(page).getByRole("button", { name: "Aplicar" }).click();
    expect((await chmodLog(page)).map((l) => l.path).sort()).toEqual(["/home/deploy/backup.tar.gz", "/home/deploy/notas.txt"]);
  });

  await scenario("dois painéis: Permissões… também no menu de cada lado", async (page) => {
    await openCommander(page);
    await prow(page, "right", "notas.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Permissões…" }).click();
    await permDlg(page).getByLabel("Valor octal").fill("664");
    await permDlg(page).getByRole("button", { name: "Aplicar" }).click();
    await expect(prow(page, "right", "notas.txt")).toContainText("rw-rw-r--");
  });

  // ---- mover (F6) ----
  const moveLog = (page: Page) => mock<{ op: string; from?: string; to?: string; path?: string }[]>(page, "sftpLog").then((l) => l.filter((x) => x.op === "move" || x.op === "remove"));

  await scenario("dois painéis: F6 na mesma conexão só muda o item de pasta (sem copiar) e sem confirmação", async (page) => {
    await openCommander(page);
    await sourceOf(page, "left").selectOption("web-01");
    await expect(pane(page, "left").getByLabel("Caminho")).toHaveValue("/home/deploy");
    await prow(page, "left", "logs").dblclick();
    await expect(pane(page, "left").getByLabel("Caminho")).toHaveValue("/home/deploy/logs");
    await prow(page, "right", "notas.txt").click();
    await page.keyboard.press("F6");
    await expect(ptransfer(page, "notas.txt")).toHaveAttribute("data-status", "done");
    await expect(ptransfer(page, "notas.txt")).toContainText("movido");
    expect(await moveLog(page)).toEqual([{ op: "move", ep: "web-01", from: "/home/deploy/notas.txt", to: "/home/deploy/logs/notas.txt" }]);
    await expect(prow(page, "right", "notas.txt")).toHaveCount(0); // saiu da origem
    await expect(prow(page, "left", "notas.txt")).toBeVisible(); // e chegou ao destino
  });

  await scenario("dois painéis: F6 entre origens diferentes pede confirmação, copia e só então apaga o original", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openCommander(page);
    await prow(page, "right", "notas.txt").click();
    await page.keyboard.press("F6");
    await expect(dialog(page)).toContainText("será copiado de");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click(); // cancelar: nada acontece
    expect(await moveLog(page)).toEqual([]);
    await expect(prow(page, "right", "notas.txt")).toBeVisible();
    await page.getByRole("button", { name: /Mover para a esquerda/ }).click(); // o foco voltou à página: o botão faz o mesmo que F6
    await dialog(page).getByRole("button", { name: "Mover" }).click();
    await expect(ptransfer(page, "notas.txt")).toHaveAttribute("data-status", "done");
    await expect(ptransfer(page, "notas.txt")).toContainText("movido");
    await expect(prow(page, "left", "notas.txt")).toBeVisible(); // chegou ao computador
    await expect(prow(page, "right", "notas.txt")).toHaveCount(0); // e saiu do servidor
    expect((await moveLog(page)).map((l) => `${l.op}:${l.path ?? ""}`)).toEqual(["remove:/home/deploy/notas.txt"]);
  });

  await scenario("dois painéis: F6 com o destino já tendo o item pergunta; cancelar mantém os dois, substituir troca", async (page) => {
    await openCommander(page);
    await sourceOf(page, "left").selectOption("web-01");
    await expect(pane(page, "left").getByLabel("Caminho")).toHaveValue("/home/deploy");
    await prow(page, "left", "logs").dblclick(); // esquerda: /home/deploy/logs (access.log, error.log)
    await expect(prow(page, "left", "access.log")).toBeVisible();
    await prow(page, "right", "app").dblclick(); // direita: /home/deploy/app (index.js)
    await prow(page, "right", "index.js").click();
    await page.keyboard.press("F2");
    await page.getByLabel("Novo nome para index.js").fill("access.log"); // mesmo nome de um item da pasta da esquerda
    await page.getByRole("button", { name: "Renomear" }).click();
    await expect(prow(page, "right", "access.log")).toBeVisible();
    await prow(page, "right", "access.log").click();
    await page.getByRole("button", { name: /Mover para a esquerda/ }).click();
    const d = page.getByRole("dialog", { name: "Já existe" });
    await expect(d).toContainText("apaga o que está lá");
    await expect(d.getByRole("button", { name: /Pular/ })).toHaveCount(0); // mover não tem «pular»
    await d.getByRole("button", { name: "Cancelar" }).click();
    expect((await moveLog(page)).filter((l) => l.op === "move")).toEqual([]);
    await expect(prow(page, "right", "access.log")).toBeVisible(); // nada mudou
    await prow(page, "right", "access.log").click(); // a lista foi atualizada: seleciona de novo
    await page.getByRole("button", { name: /Mover para a esquerda/ }).click();
    await page.getByRole("dialog", { name: "Já existe" }).getByRole("button", { name: "Substituir" }).click();
    await expect.poll(async () => (await moveLog(page)).filter((l) => l.op === "move").length).toBe(1);
    await expect(prow(page, "right", "access.log")).toHaveCount(0);
  });

  // ---- editar arquivo remoto ----
  const editRow = (page: Page, name: string) => page.getByRole("region", { name: "Arquivos em edição" }).locator(`[data-edit="${name}"]`);
  const editLog = (page: Page) => mock<{ op: string; path?: string; force?: boolean }[]>(page, "sftpLog").then((l) => l.filter((x) => x.op.startsWith("edit")));

  await scenario("arquivos: Editar baixa e abre no editor; enviar só vale depois de alterar e só quando você pede", async (page) => {
    await openFiles(page);
    await fileRow(page, "notas.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar" }).click();
    await expect(editRow(page, "notas.txt")).toContainText("Editando notas.txt");
    await expect(editRow(page, "notas.txt").getByRole("button", { name: "Enviar alterações" })).toBeDisabled(); // nada alterado ainda
    expect(await editLog(page)).toEqual([{ op: "edit-open", ep: "web-01", path: "/home/deploy/notas.txt" }]);
    await mock(page, "touchEdit", "notas.txt"); // o usuário salvou no editor
    await expect(editRow(page, "notas.txt")).toContainText("alterado");
    await expect(editRow(page, "notas.txt").getByRole("button", { name: "Enviar alterações" })).toBeEnabled();
    expect((await editLog(page)).some((l) => l.op === "edit-save")).toBe(false); // nada foi enviado sozinho
    await editRow(page, "notas.txt").getByRole("button", { name: "Enviar alterações" }).click();
    await expect(editRow(page, "notas.txt")).toContainText("Enviado ao servidor");
    await expect(editRow(page, "notas.txt")).not.toContainText("— alterado");
    expect((await editLog(page)).filter((l) => l.op === "edit-save")).toEqual([{ op: "edit-save", ep: "web-01", path: "/home/deploy/notas.txt", force: false }]);
    await editRow(page, "notas.txt").getByRole("button", { name: "Fechar" }).click();
    await expect(editRow(page, "notas.txt")).toHaveCount(0);
    expect((await editLog(page)).at(-1)?.op).toBe("edit-close");
  });

  await scenario("arquivos: se o servidor mudou o arquivo, pergunta antes de substituir (cancelar mantém o servidor)", async (page) => {
    await openFiles(page);
    await fileRow(page, "notas.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar" }).click();
    await mock(page, "touchEdit", "notas.txt");
    await mock(page, "remoteChange", "notas.txt"); // outra pessoa mexeu no servidor
    await expect(editRow(page, "notas.txt")).toContainText("alterado");
    await editRow(page, "notas.txt").getByRole("button", { name: "Enviar alterações" }).click();
    await expect(dialog(page)).toContainText("mudou no servidor");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(editRow(page, "notas.txt")).toContainText("Não enviado");
    expect((await editLog(page)).some((l) => l.op === "edit-save")).toBe(false);
    await editRow(page, "notas.txt").getByRole("button", { name: "Enviar alterações" }).click();
    await dialog(page).getByRole("button", { name: "Enviar mesmo assim" }).click();
    await expect(editRow(page, "notas.txt")).toContainText("Enviado ao servidor");
    expect((await editLog(page)).filter((l) => l.op === "edit-save")).toEqual([{ op: "edit-save", ep: "web-01", path: "/home/deploy/notas.txt", force: true }]);
  });

  await scenario("arquivos: descartar com alterações pede confirmação; executável e arquivo grande são recusados", async (page) => {
    await openFiles(page);
    await fileRow(page, "notas.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar" }).click();
    await mock(page, "touchEdit", "notas.txt");
    await expect(editRow(page, "notas.txt")).toContainText("alterado");
    await editRow(page, "notas.txt").getByRole("button", { name: "Descartar" }).click();
    await expect(dialog(page)).toContainText("serão perdidas");
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(editRow(page, "notas.txt")).toBeVisible();
    await editRow(page, "notas.txt").getByRole("button", { name: "Descartar" }).click();
    await dialog(page).getByRole("button", { name: "Descartar" }).click();
    await expect(editRow(page, "notas.txt")).toHaveCount(0);
    // arquivo grande (backup.tar.gz, 48 MB): recusado, nada abre
    await fileRow(page, "backup.tar.gz").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar" }).click();
    await expect(page.getByRole("alert")).toContainText("limite para editar é 5 MB");
    // pasta não tem «Editar» habilitado
    await fileRow(page, "logs").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Editar" })).toBeDisabled();
  });

  await scenario("dois painéis: Editar no menu do lado do servidor (e não no lado deste computador)", async (page) => {
    await openCommander(page);
    await prow(page, "left", "notas-local.txt").click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Editar" })).toHaveCount(0); // arquivo local: use o seu editor
    await page.keyboard.press("Escape");
    await prow(page, "right", "notas.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar" }).click();
    await expect(editRow(page, "notas.txt")).toContainText("Editando notas.txt");
  });

  // ---- abrir os arquivos na pasta atual do terminal (OSC 7) ----
  await scenario("terminal: «Abrir arquivos na pasta atual» fica desabilitado quando o servidor não informa a pasta", async (page) => {
    await openSession(page, "web-01");
    await termMenu(page);
    const item = page.getByRole("menuitem", { name: "Abrir arquivos na pasta atual do terminal" });
    await expect(item).toBeDisabled();
    await expect(item).toHaveAttribute("title", /não informa a pasta atual/);
  });

  await scenario("terminal: com OSC 7 o menu abre os arquivos na pasta em que o shell está (e cai na inicial se ela sumiu)", async (page) => {
    await openSession(page, "web-01");
    await run(page, "osc7-on");
    await run(page, "cd /home/deploy/logs");
    await termMenu(page);
    const item = page.getByRole("menuitem", { name: "Abrir arquivos na pasta atual do terminal" });
    await expect(item).toBeEnabled();
    await expect(item).toHaveAttribute("title", "/home/deploy/logs");
    await item.click();
    await expect(files(page)).toBeVisible();
    await expect(page.getByLabel("Caminho")).toHaveValue("/home/deploy/logs");
    expect(await rowNames(page)).toEqual(["access.log", "error.log"]);
    // uma pasta que não existe no servidor: abre na pasta inicial
    await tabs(page, "web-01").first().click();
    await run(page, "cd /nao/existe");
    await termMenu(page);
    await page.getByRole("menuitem", { name: "Abrir arquivos na pasta atual do terminal" }).click();
    await expect(page.getByLabel("Caminho").last()).toHaveValue("/home/deploy");
  });

  // ---- sincronizar pastas ----
  const syncDlg = (page: Page) => page.getByRole("dialog", { name: "Sincronizar pastas" });

  await scenario("dois painéis: Sincronizar mostra a prévia (sem copiar), copia o que falta e depois diz que não há nada a copiar", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openCommander(page);
    await prow(page, "left", "Documentos").dblclick(); // este computador: relatorio.pdf + contratos/{a,b}.pdf
    await prow(page, "right", "app").dblclick(); // servidor: só index.js
    await expect(prow(page, "left", "relatorio.pdf")).toBeVisible();
    await page.getByRole("button", { name: /Sincronizar →/ }).click();
    const d = syncDlg(page);
    await expect(d.getByRole("status").first()).toContainText("3 novos");
    await expect(d).toContainText("1 pasta nova");
    await expect(d.getByRole("list", { name: "O que será copiado" })).toContainText("contratos/a.pdf");
    await expect(d).toContainText("Nada é apagado");
    // cancelar: nada foi copiado
    await d.getByRole("button", { name: "Cancelar" }).click();
    expect((await mock<{ op: string }[]>(page, "sftpLog")).filter((l) => l.op === "copy")).toEqual([]);
    await expect(prow(page, "right", "relatorio.pdf")).toHaveCount(0);
    // confirmar: copia
    await page.getByRole("button", { name: /Sincronizar →/ }).click();
    await syncDlg(page).getByRole("button", { name: "Copiar 3 arquivos" }).click();
    await expect(ptransfer(page, "Sincronização de pastas")).toHaveAttribute("data-status", "done");
    await expect(ptransfer(page, "Sincronização de pastas")).toContainText("3 arquivo(s)");
    await expect(prow(page, "right", "relatorio.pdf")).toBeVisible();
    await expect(prow(page, "right", "contratos")).toBeVisible();
    await expect(prow(page, "right", "index.js")).toBeVisible(); // o que só existe no destino ficou
    // de novo: igual
    await page.getByRole("button", { name: /Sincronizar →/ }).click();
    await expect(syncDlg(page).getByRole("status").first()).toContainText("nada a copiar");
    await expect(syncDlg(page).getByRole("button", { name: "Nada a copiar" })).toBeDisabled();
  });

  await scenario("dois painéis: Sincronizar também no sentido contrário (do servidor para este computador)", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openCommander(page);
    await prow(page, "left", "Documentos").dblclick();
    await prow(page, "right", "logs").dblclick(); // servidor: access.log, error.log
    await page.getByRole("button", { name: /← Sincronizar/ }).click();
    await expect(syncDlg(page).getByRole("status").first()).toContainText("2 novos");
    await syncDlg(page).getByRole("button", { name: "Copiar 2 arquivos" }).click();
    await expect(ptransfer(page, "Sincronização de pastas")).toHaveAttribute("data-status", "done");
    await expect(prow(page, "left", "access.log")).toBeVisible();
  });

  // ---- temas completos da interface, personalizado e temas externos ----
  const uiThemeOf = (page: Page) => page.evaluate(() => document.documentElement.dataset.uiTheme);
  const cssVar = (page: Page, name: string) => page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);
  const themeCard = (page: Page, name: string) => prefs(page).getByRole("radiogroup", { name: "Tema da interface" }).getByRole("radio", { name, exact: true });
  const TOKYO = JSON.stringify({ format: "ssh-remote-theme", version: 1, name: "Tokyo Night", author: "Alguém", kind: "dark", ui: { bg: "#1a1b26", fg: "#c0caf5", accent: "#7aa2f7" } });
  const CAMPBELL = JSON.stringify({ name: "Campbell", foreground: "#cccccc", background: "#0c0c0c", cursorColor: "#ffffff", black: "#0c0c0c", red: "#c50f1f", green: "#13a10e", yellow: "#c19c00", blue: "#0037da", purple: "#881798", cyan: "#3a96dd", white: "#cccccc", brightBlack: "#767676", brightRed: "#e74856", brightGreen: "#16c60c", brightYellow: "#f9f1a5", brightBlue: "#3b78ff", brightPurple: "#b4009e", brightCyan: "#61d6d6", brightWhite: "#f2f2f2" });
  const importFile = async (page: Page, path: string, text: string) => {
    await page.evaluate(([p, t]) => (window as unknown as { __mock: { setExport(p: string, t: string): void } }).__mock.setExport(p, t), [path, text]);
    await prefs(page).getByRole("button", { name: "Importar tema…" }).click();
    await answerPicker(page, path);
  };

  await scenario("tema da interface: escolher Nord muda o aplicativo todo, persiste e não mexe no esquema do terminal", async (page) => {
    await openSession(page, "web-01");
    const termBefore = await bgOf(page, ".term-host");
    await openPrefs(page);
    await themeCard(page, "Nord").click();
    await expect.poll(() => uiThemeOf(page)).toBe("nord");
    expect(await themeOf(page)).toBe("dark"); // o tipo continua escuro
    expect(await cssVar(page, "--bg")).toBe("#2e3440");
    expect(await bgOf(page, "body")).toBe("rgb(46, 52, 64)");
    expect(await bgOf(page, ".term-host")).toBe(termBefore); // o terminal é independente (Automático = SSH Remote escuro)
    await expect(themeCard(page, "Nord")).toHaveAttribute("aria-checked", "true");
    await expect.poll(async () => (await disk(page)).settings?.theme).toBe("nord");
    await page.keyboard.press("Escape");
    await page.reload();
    await ready(page);
    expect(await uiThemeOf(page)).toBe("nord");
    expect(await cssVar(page, "--bg")).toBe("#2e3440");
  });

  await scenario("tema da interface: o sol/lua troca para o par da família (e para o SSH Remote quando não há par)", async (page) => {
    await openPrefs(page);
    await themeCard(page, "Solarized (escuro)").click();
    await page.keyboard.press("Escape");
    const toggle = page.getByRole("button", { name: "Alternar tema" });
    await toggle.click();
    await expect.poll(() => uiThemeOf(page)).toBe("solarized-light");
    expect(await themeOf(page)).toBe("light");
    await toggle.click();
    await expect.poll(() => uiThemeOf(page)).toBe("solarized-dark");
    await openPrefs(page);
    await themeCard(page, "Dracula").click();
    await page.keyboard.press("Escape");
    await toggle.click(); // só há versão escura: vai ao SSH Remote claro
    await expect.poll(() => uiThemeOf(page)).toBe("light");
    await toggle.click();
    await expect.poll(() => uiThemeOf(page)).toBe("dark");
    expect(await cssVar(page, "--bg")).toBe(""); // dark/light vêm do CSS, sem variáveis por cima
  });

  await scenario("tema da interface: o personalizado usa as cores escolhidas e corrige o que ficaria ilegível", async (page) => {
    await openPrefs(page);
    await themeCard(page, "Personalizado").click();
    const box = prefs(page).getByRole("group", { name: "Tema personalizado" });
    await expect(box).toBeVisible();
    await box.getByLabel("Tipo do tema personalizado").selectOption("light");
    await box.getByLabel("Cor de fundo").fill("#fffbe6");
    await box.getByLabel("Cor do texto").fill("#222222");
    await box.getByLabel("Cor de destaque").fill("#0b5fff");
    await expect.poll(() => uiThemeOf(page)).toBe("custom");
    expect(await themeOf(page)).toBe("light");
    expect(await cssVar(page, "--bg")).toBe("#fffbe6");
    expect(await cssVar(page, "--fg")).toBe("#222222");
    await expect(box.getByRole("status")).toHaveCount(0); // as cores servem: nada foi ajustado
    // texto quase igual ao fundo: o app corrige para continuar legível e avisa
    await box.getByLabel("Cor do texto").fill("#f4f0dc");
    await expect(box.getByRole("status")).toContainText("Ajustamos o texto");
    expect(await cssVar(page, "--fg")).not.toBe("#f4f0dc");
    await expect.poll(async () => (await disk(page)).settings?.theme).toBe("custom");
    const saved = (await disk(page)).settings as { custom_theme?: { kind: string; bg: string } };
    expect([saved.custom_theme?.kind, saved.custom_theme?.bg]).toEqual(["light", "#fffbe6"]);
    await box.getByRole("button", { name: "Restaurar" }).click();
    expect(await cssVar(page, "--bg")).toBe("#1a1b26");
  });

  await scenario("tema da interface: importar um tema externo (formato próprio), usá-lo e removê-lo", async (page) => {
    await openPrefs(page);
    await importFile(page, "/home/usuario/tokyo.sshr-theme.json", TOKYO);
    await expect(prefs(page).getByRole("status").first()).toContainText("Importado: Tokyo Night");
    await expect(prefs(page).getByRole("status").filter({ hasText: "não traz cores de terminal" })).toBeVisible();
    await expect(themeCard(page, "Tokyo Night")).toBeVisible();
    await expect(prefs(page).getByRole("radiogroup", { name: "Tema da interface" }).getByText("externo")).toBeVisible();
    await themeCard(page, "Tokyo Night").click();
    await expect.poll(() => uiThemeOf(page)).toBe("ext:tokyo-night");
    expect(await cssVar(page, "--bg")).toBe("#1a1b26");
    expect((await mock<{ op: string }[]>(page, "themeOps")).map((o) => o.op)).toEqual(["import"]);
    // sobrevive a recarregar (o tema vem da pasta de temas)
    await page.keyboard.press("Escape");
    await page.reload();
    await ready(page);
    await expect.poll(() => uiThemeOf(page)).toBe("ext:tokyo-night");
    // remover pede confirmação e volta ao tema padrão
    await openPrefs(page);
    await prefs(page).getByRole("button", { name: "Remover tema Tokyo Night" }).click();
    await dialog(page).getByRole("button", { name: "Cancelar" }).click();
    await expect(themeCard(page, "Tokyo Night")).toBeVisible();
    await prefs(page).getByRole("button", { name: "Remover tema Tokyo Night" }).click();
    await dialog(page).getByRole("button", { name: "Remover" }).click();
    await expect(themeCard(page, "Tokyo Night")).toHaveCount(0);
    await expect.poll(() => uiThemeOf(page)).toBe("dark");
    await expect.poll(async () => (await disk(page)).settings?.theme).toBe("dark");
  });

  await scenario("tema da interface: um esquema do Windows Terminal vira tema e esquema de terminal à parte (sem mexer no terminal)", async (page) => {
    await openSession(page, "web-01");
    const termBefore = await bgOf(page, ".term-host");
    await openPrefs(page);
    await importFile(page, "/home/usuario/campbell.json", CAMPBELL);
    await expect(themeCard(page, "Campbell")).toBeVisible();
    await themeCard(page, "Campbell").click();
    await expect.poll(() => uiThemeOf(page)).toBe("ext:campbell");
    expect(await bgOf(page, ".term-host")).toBe(termBefore); // escolher o tema não troca o esquema do terminal
    const scheme = prefs(page).getByLabel("Esquema de cores");
    await expect(scheme.locator("option", { hasText: "Campbell (externo)" })).toHaveCount(1);
    await scheme.selectOption({ label: "Campbell (externo)" });
    await expect.poll(() => bgOf(page, ".term-host")).toBe("rgb(12, 12, 12)"); // agora sim, por escolha explícita
    await expect.poll(async () => (await disk(page)).settings?.terminal_scheme).toBe("ext:campbell");
  });

  await scenario("tema da interface: arquivo inválido mostra o motivo e arquivos ruins da pasta são listados sem derrubar nada", async (page) => {
    await page.evaluate(() => (window as unknown as { __mock: { setThemeErrors(l: unknown[]): void } }).__mock.setThemeErrors([{ file: "quebrado.json", message: "JSON inválido: expected value at line 1 column 1" }]));
    await page.reload();
    await ready(page);
    await openPrefs(page);
    await expect(prefs(page).getByRole("alert")).toContainText("quebrado.json");
    await importFile(page, "/home/usuario/lixo.json", JSON.stringify({ qualquer: "coisa" }));
    await expect(prefs(page).getByRole("alert").filter({ hasText: "formato de tema não reconhecido" })).toBeVisible();
    await importFile(page, "/home/usuario/incompleto.sshr-theme.json", JSON.stringify({ format: "ssh-remote-theme", version: 1, name: "X", kind: "dark", ui: { bg: "#000000" } }));
    await expect(prefs(page).getByRole("alert").filter({ hasText: "ui.fg" })).toBeVisible();
    await expect(prefs(page).getByRole("radiogroup", { name: "Tema da interface" }).getByRole("radio")).toHaveCount(12); // Sistema + 10 embutidos + Personalizado (o arquivo inválido não virou tema)
  });

  // ---- esquema de cores do terminal por conexão e por pasta ----
  const termBg = (page: Page) => page.locator(".term-host").last().evaluate((e) => getComputedStyle(e).backgroundColor);

  await scenario("esquema por conexão: só aquela conexão usa o esquema escolhido; as outras seguem o das Preferências", async (page) => {
    const dlg = await editConn(page, "web-01", "Terminal");
    await dlg.getByLabel("Esquema de cores do terminal", { exact: true }).selectOption({ label: "Dracula" });
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => (find((await disk(page)).roots, (n) => n.id === "web-01") as { terminal_scheme?: string | null }).terminal_scheme).toBe("dracula");
    await openSession(page, "web-01");
    await expect.poll(() => termBg(page)).toBe("rgb(40, 42, 54)"); // fundo do Dracula
    await openSession(page, "web-02");
    await expect.poll(() => termBg(page)).toBe("rgb(10, 15, 28)"); // sem esquema próprio: o padrão do tema (SSH Remote escuro)
    // mudar o esquema da conexão vale ao vivo, na sessão aberta
    await tabs(page, "web-01").first().click();
    const again = await editConn(page, "web-01", "Terminal");
    await again.getByLabel("Esquema de cores do terminal", { exact: true }).selectOption({ label: "Nord" });
    await again.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(() => termBg(page)).toBe("rgb(46, 52, 64)");
    // «Usar o das Preferências» volta ao global
    const last = await editConn(page, "web-01", "Terminal");
    await last.getByLabel("Esquema de cores do terminal", { exact: true }).selectOption({ label: "Usar o das Preferências" });
    await last.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(() => termBg(page)).toBe("rgb(10, 15, 28)");
    await expect.poll(async () => (find((await disk(page)).roots, (n) => n.id === "web-01") as { terminal_scheme?: string | null }).terminal_scheme ?? null).toBeNull();
  });

  await scenario("esquema por pasta: a pasta define, a conexão em «Herdar da pasta» usa e a própria escolha vence", async (page) => {
    await treeRow(page, "Produção").hover();
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Editar", exact: true }).click();
    const fdlg = page.locator(".modal").first();
    await fdlg.getByRole("checkbox", { name: "Esquema do terminal" }).check();
    await fdlg.getByLabel("Esquema do terminal padrão").selectOption({ label: "Gruvbox (escuro)" });
    await fdlg.getByRole("button", { name: "Salvar" }).click();
    const dlg = await editConn(page, "web-02", "Terminal");
    const field = dlg.getByLabel("Esquema de cores do terminal", { exact: true });
    await dlg.locator(".fld", { hasText: "Esquema de cores do terminal" }).getByLabel("Herdar da pasta").check();
    await expect(field).toBeDisabled();
    await expect(field).toHaveValue("gruvbox-dark");
    await expect(field).toHaveAttribute("title", /Produção/);
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await openSession(page, "web-02");
    await expect.poll(() => termBg(page)).toBe("rgb(40, 40, 40)"); // fundo do Gruvbox (escuro): #282828
    // escolha própria, sem herdar, vence a da pasta
    const own = await editConn(page, "web-02", "Terminal");
    await own.locator(".fld", { hasText: "Esquema de cores do terminal" }).getByLabel("Herdar da pasta").uncheck();
    await own.getByLabel("Esquema de cores do terminal", { exact: true }).selectOption({ label: "Monokai" });
    await own.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(() => termBg(page)).toBe("rgb(39, 40, 34)"); // #272822
  });

  // ---- renomear a aba no próprio título ----
  await scenario("renomear a aba no título: duplo clique edita ali mesmo; Enter confirma, Esc cancela, sair do campo confirma", async (page) => {
    await openSession(page, "web-01");
    const tab = () => tabs(page, "web-01").first();
    await tab().locator(".dv-default-tab-content").dblclick();
    const field = page.getByLabel("Nome da aba");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("web-01");
    await expect(page.getByRole("dialog")).toHaveCount(0); // sem diálogo: é no próprio título
    await field.fill("deploy");
    await page.keyboard.press("Enter");
    await expect(tabs(page, "deploy")).toHaveCount(1);
    await expect(field).toHaveCount(0);
    // Esc cancela e mantém o nome
    await tabs(page, "deploy").locator(".dv-default-tab-content").dblclick();
    await page.getByLabel("Nome da aba").fill("descartado");
    await page.keyboard.press("Escape");
    await expect(tabs(page, "deploy")).toHaveCount(1);
    await expect(tabs(page, "descartado")).toHaveCount(0);
    // clicar fora confirma
    await tabs(page, "deploy").locator(".dv-default-tab-content").dblclick();
    await page.getByLabel("Nome da aba").fill("logs");
    await page.locator(".sidebar").click({ position: { x: 20, y: 400 } });
    await expect(tabs(page, "logs")).toHaveCount(1);
    // vazio volta ao nome da conexão
    await tabs(page, "logs").locator(".dv-default-tab-content").dblclick();
    await page.getByLabel("Nome da aba").fill("  ");
    await page.keyboard.press("Enter");
    await expect(tabs(page, "web-01")).toHaveCount(1);
  });

  await scenario("renomear a aba no título: F2 renomeia a aba ativa; o menu «Renomear» também edita no título", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "web-02");
    await page.locator(".xterm").last().click();
    await page.keyboard.press("F2");
    await expect(page.getByLabel("Nome da aba")).toBeFocused();
    await page.getByLabel("Nome da aba").fill("banco");
    await page.keyboard.press("Enter");
    await expect(tabs(page, "banco")).toHaveCount(1); // a ativa era a web-02
    await expect(tabs(page, "web-01")).toHaveCount(1); // a outra ficou como estava
    await tabs(page, "web-01").first().click({ button: "right" });
    await page.getByRole("menuitem", { name: "Renomear" }).click();
    await expect(page.getByLabel("Nome da aba")).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Nome da aba")).toHaveCount(0);
  });

  await scenario("renomear a aba no título: o F2 da árvore e o das listas de arquivos continuam sendo deles", async (page) => {
    await openSession(page, "web-01");
    await treeRow(page, "web-02").click();
    await page.keyboard.press("F2");
    await expect(page.getByLabel("Nome da aba")).toHaveCount(0); // a árvore tratou o F2 (renomear a conexão)
    await page.keyboard.press("Escape");
    await rowMenu(page, "web-01");
    await page.getByRole("menuitem", { name: "Abrir arquivos (SFTP)" }).click();
    await expect(page.getByRole("grid", { name: "Arquivos" })).toBeVisible();
    await page.locator('[data-name="notas.txt"]').click();
    await page.keyboard.press("F2");
    await expect(page.getByRole("dialog", { name: "Renomear" })).toBeVisible(); // o painel de arquivos renomeia o arquivo
    await expect(page.getByLabel("Nome da aba")).toHaveCount(0);
  });

  // ---- seletor de arquivos do aplicativo ----
  const picker = (page: Page) => page.locator(".file-picker");
  const pickerNames = (page: Page) => picker(page).locator("[data-name]").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.name));
  const pickerRow = (page: Page, name: string) => picker(page).locator(`[data-name="${name}"]`);

  await scenario("seletor de arquivos: navega pelas pastas, filtra por tipo, mostra ocultos e escolhe o arquivo", async (page) => {
    // o arquivo que será escolhido precisa ter conteúdo para o importador do simulador (800 bytes, como no computador simulado)
    await page.evaluate(() => (window as unknown as { __mock: { setExport(p: string, t: string): void } }).__mock.setExport("/home/usuario/notas-local.txt", "x".repeat(800)));
    await openPrefs(page);
    await prefs(page).getByRole("button", { name: "Importar tema…" }).click();
    const p = picker(page);
    await expect(p).toBeVisible();
    await expect(p.getByLabel("Caminho")).toHaveValue("/home/usuario"); // sem última pasta: a pasta pessoal
    // filtro «Temas»: só pastas (nenhum arquivo .json/.yaml/.itermcolors aqui); ocultos escondidos
    await expect.poll(() => pickerNames(page)).toEqual(["Documentos", "Downloads"]);
    await p.getByLabel("Tipo de arquivo").selectOption({ label: "Todos os arquivos" });
    expect(await pickerNames(page)).toEqual(["Documentos", "Downloads", "exportacao-mremoteng.xml", "foto.png", "notas-local.txt"]);
    await p.getByLabel("ocultos").check();
    expect(await pickerNames(page)).toEqual([".ssh", "Documentos", "Downloads", "exportacao-mremoteng.xml", "foto.png", "notas-local.txt"]);
    await p.getByLabel("ocultos").uncheck();
    // ordenar por tamanho (pastas continuam primeiro)
    await p.getByRole("columnheader", { name: "Tamanho" }).getByRole("button").click();
    expect((await pickerNames(page)).slice(2)).toEqual(["notas-local.txt", "exportacao-mremoteng.xml", "foto.png"]); // 800 B, 20 KB, 350 KB
    // navegar: duplo clique em pasta, pasta acima, Backspace
    await pickerRow(page, "Documentos").dblclick();
    await expect(p.getByLabel("Caminho")).toHaveValue("/home/usuario/Documentos");
    await p.getByRole("button", { name: "Pasta acima" }).click();
    await expect(p.getByLabel("Caminho")).toHaveValue("/home/usuario");
    await pickerRow(page, "Downloads").click();
    await page.keyboard.press("Enter"); // Enter numa pasta selecionada entra nela
    await expect(p.getByLabel("Caminho")).toHaveValue("/home/usuario/Downloads");
    await page.keyboard.press("Backspace");
    await expect(p.getByLabel("Caminho")).toHaveValue("/home/usuario");
    // digitar o começo do nome seleciona
    await page.keyboard.type("fo");
    await expect(pickerRow(page, "foto.png")).toHaveAttribute("aria-selected", "true");
    // escolher: o arquivo vai ao importador (que o recusa por não ser um tema)
    await pickerRow(page, "notas-local.txt").click();
    await expect(p.getByRole("status")).toContainText("notas-local.txt");
    await p.getByRole("button", { name: "Abrir" }).click();
    await expect(p).toHaveCount(0);
    await expect(prefs(page).getByRole("alert")).toContainText("formato de tema não reconhecido");
  });

  await scenario("seletor de arquivos: pede um arquivo (aviso se nada foi selecionado), Esc cancela e caminho inexistente é explicado", async (page) => {
    await openPrefs(page);
    await prefs(page).getByRole("button", { name: "Importar tema…" }).click();
    const p = picker(page);
    await p.getByRole("button", { name: "Abrir" }).click();
    await expect(p.getByRole("alert")).toContainText("Selecione um arquivo");
    await p.getByLabel("Caminho").fill("/nao/existe");
    await p.getByLabel("Caminho").press("Enter");
    await expect(p.getByRole("alert")).toContainText("não existe");
    await p.getByLabel("Caminho").fill("~/Documentos"); // «~» é a pasta pessoal
    await p.getByLabel("Caminho").press("Enter");
    await expect(p.getByLabel("Caminho")).toHaveValue("/home/usuario/Documentos");
    await page.keyboard.press("Escape");
    await expect(p).toHaveCount(0);
    await expect(prefs(page).getByRole("alert")).toHaveCount(0); // cancelar não importa nada
    expect((await mock<{ op: string }[]>(page, "themeOps")).length).toBe(0);
  });

  await scenario("seletor de arquivos: gravar recusa nome inválido, acrescenta a extensão e pergunta antes de substituir", async (page) => {
    await page.getByRole("button", { name: "Exportar conexões" }).click();
    const p = picker(page);
    await expect(p.getByLabel("Nome do arquivo")).toHaveValue("ssh-remote-conexoes.json");
    await p.getByLabel("Nome do arquivo").fill("a/b");
    await p.getByRole("button", { name: "Salvar" }).click();
    await expect(p.getByRole("alert")).toContainText("não pode conter");
    await p.getByLabel("Nome do arquivo").fill("backup");
    await p.getByRole("button", { name: "Salvar" }).click(); // sem extensão: vira backup.json
    await expect(statusText(page)).toContainText("Exportado");
    expect(await page.evaluate(() => (window as unknown as { __mock: { exported(p: string): string | undefined } }).__mock.exported("/home/usuario/backup.json"))).toBeTruthy();
    // de novo, no mesmo nome: pergunta antes de substituir; recusar mantém o seletor aberto
    await page.getByRole("button", { name: "Exportar conexões" }).click();
    await expect(p.getByLabel("Caminho")).toHaveValue("/home/usuario"); // lembra a última pasta
    await pickerRow(page, "backup.json").click(); // clicar num arquivo existente copia o nome
    await expect(p.getByLabel("Nome do arquivo")).toHaveValue("backup.json");
    await p.getByRole("button", { name: "Salvar" }).click();
    await expect(page.getByRole("alertdialog", { name: "Substituir o arquivo?" })).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancelar" }).click();
    await expect(p).toBeVisible();
    await p.getByRole("button", { name: "Salvar" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Substituir" }).click();
    await expect(p).toHaveCount(0);
  });

  await scenario("seletor de arquivos: escolhe uma pasta (a aberta ou a selecionada), cria pasta nova e lembra a última por tipo de escolha", async (page) => {
    await openPrefs(page);
    await prefs(page).getByRole("tab", { name: "Logs das sessões" }).click();
    await prefs(page).getByRole("button", { name: "Escolher…" }).click();
    const p = picker(page);
    await expect.poll(() => pickerNames(page)).toEqual(["Documentos", "Downloads"]); // pasta: só mostra pastas
    await p.getByRole("button", { name: "Nova pasta" }).click();
    await page.getByLabel("Nome da pasta").fill("meus-logs");
    await page.getByRole("button", { name: "Criar" }).click();
    await expect(p.getByLabel("Caminho")).toHaveValue("/home/usuario/meus-logs"); // já entra na pasta criada
    await p.getByRole("button", { name: "Escolher pasta" }).click(); // sem seleção: escolhe a pasta aberta
    await expect(prefs(page).getByLabel("Pasta dos logs")).toHaveValue("/home/usuario/meus-logs");
    // lembra: a próxima escolha de logs abre na última pasta
    await prefs(page).getByRole("button", { name: "Escolher…" }).click();
    await expect(p.getByLabel("Caminho")).toHaveValue("/home/usuario/meus-logs");
    await p.getByRole("button", { name: "Pasta acima" }).click();
    await pickerRow(page, "Documentos").click(); // com uma subpasta selecionada, escolhe ela
    await p.getByRole("button", { name: "Escolher pasta" }).click();
    await expect(prefs(page).getByLabel("Pasta dos logs")).toHaveValue("/home/usuario/Documentos");
  });

  await scenario("seletor de arquivos: «Enviar arquivos» escolhe vários de uma vez (Ctrl/Shift)", async (page) => {
    await mock(page, "setTransferDelay", 5);
    await openFiles(page);
    await page.getByRole("button", { name: "Enviar arquivos" }).click();
    const p = picker(page);
    await pickerRow(page, "foto.png").click();
    await pickerRow(page, "notas-local.txt").click({ modifiers: ["Control"] });
    await expect(p.getByRole("status")).toContainText("2 arquivos selecionados");
    await p.getByRole("button", { name: "Abrir" }).click();
    await expect(transfer(page, "foto.png")).toHaveAttribute("data-status", "done");
    await expect(transfer(page, "notas-local.txt")).toHaveAttribute("data-status", "done");
    await expect(fileRow(page, "foto.png")).toBeVisible();
  });

  // ---- cópia em programas de tela cheia: OSC 52 e mouse capturado (#43) ----
  const runCmd = async (page: Page, cmd: string) => { await page.locator(".xterm").last().click(); await page.keyboard.type(cmd); await page.keyboard.press("Enter"); };
  const selCount = (page: Page) => page.locator(".xterm-selection div").count();
  /** Arrasta o mouse sobre a linha com o texto (com ou sem Shift) e devolve quantas faixas de seleção apareceram. */
  const dragOver = async (page: Page, text: string, shift = false) => {
    const b = (await page.locator(".xterm-rows > div", { hasText: text }).last().boundingBox())!;
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.move(b.x + 4, b.y + b.height / 2); await page.mouse.down();
    await page.mouse.move(b.x + 140, b.y + b.height / 2, { steps: 6 }); await page.mouse.up();
    if (shift) await page.keyboard.up("Shift");
    return selCount(page);
  };
  const setTermPref = async (page: Page, name: RegExp, on: boolean) => {
    await openPrefs(page);
    await prefs(page).getByRole("tab", { name: "Terminal" }).click();
    await prefs(page).getByRole("checkbox", { name }).setChecked(on);
    await page.keyboard.press("Escape");
  };
  const badge = (page: Page) => page.locator(".script-badge");

  await scenario("OSC 52: um programa copia para a área de transferência (UTF-8 intacto) e a aba avisa", async (page) => {
    await openSession(page, "web-01");
    await mock(page, "setClipboard", "ANTES");
    await runCmd(page, "osc52 ação 日本 🚀");
    await expect.poll(() => mock<string>(page, "clipboard")).toBe("ação 日本 🚀");
    await expect(badge(page)).toContainText("copiou 9 caracteres");
  });

  await scenario("OSC 52: o pedido de leitura nunca é atendido e não mexe na área de transferência", async (page) => {
    await openSession(page, "web-01");
    await mock(page, "setClipboard", "SEGREDO");
    await runCmd(page, "osc52-ler");
    await runCmd(page, "echo depois");
    await expect(page.locator(".xterm-rows").last()).toContainText("depois");
    expect(await mock<string>(page, "clipboard")).toBe("SEGREDO");
    await expect(badge(page)).toHaveCount(0);
  });

  await scenario("OSC 52: desligado nas Preferências, o pedido é recusado com aviso", async (page) => {
    await openSession(page, "web-01");
    await setTermPref(page, /Permitir que programas copiem/, false);
    await expect.poll(async () => (await disk(page)).settings?.terminal_clipboard).toBe(false);
    await mock(page, "setClipboard", "ANTES");
    await runCmd(page, "osc52 novo");
    await expect(badge(page)).toContainText("desligado");
    expect(await mock<string>(page, "clipboard")).toBe("ANTES");
  });

  await scenario("OSC 52 por conexão: a conexão bloqueia ou libera mesmo contra a preferência global", async (page) => {
    await openSession(page, "web-01");
    const dlg = await editConn(page, "web-01", "Terminal");
    await dlg.getByLabel("Programas copiarem para a área de transferência (OSC 52)").selectOption("false");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => find((await disk(page)).roots, (n) => n.id === "web-01")).toMatchObject({ terminal_clipboard: false });
    await mock(page, "setClipboard", "ANTES");
    await runCmd(page, "osc52 bloqueado");
    await expect(badge(page)).toContainText("desligado");
    expect(await mock<string>(page, "clipboard")).toBe("ANTES");
    // global desligado, conexão libera
    await setTermPref(page, /Permitir que programas copiem/, false);
    const dlg2 = await editConn(page, "web-01", "Terminal");
    await dlg2.getByLabel("Programas copiarem para a área de transferência (OSC 52)").selectOption("true");
    await dlg2.getByRole("button", { name: "Salvar" }).click();
    await runCmd(page, "osc52 liberado");
    await expect.poll(() => mock<string>(page, "clipboard")).toBe("liberado");
  });

  await scenario("mouse capturado: arrastar não seleciona, Shift seleciona e a aba explica", async (page) => {
    await openSession(page, "web-01");
    await runCmd(page, "mouse-on");
    await expect(page.locator(".xterm-rows").last()).toContainText("linha-copiavel-um");
    await expect(badge(page)).toContainText("segure Shift");
    expect(await dragOver(page, "linha-copiavel-um")).toBe(0);
    expect(await dragOver(page, "linha-copiavel-um", true)).toBeGreaterThan(0);
  });

  await scenario("«Sempre selecionar com o mouse»: arrastar seleciona mesmo com o mouse capturado, e o estilo PuTTY copia ao soltar", async (page) => {
    await openSession(page, "web-01");
    await setTermPref(page, /Sempre selecionar com o mouse/, true);
    await openPrefs(page);
    await prefs(page).getByRole("tab", { name: "Terminal" }).click();
    await prefs(page).getByRole("radio", { name: /PuTTY/ }).check();
    await page.keyboard.press("Escape");
    await runCmd(page, "mouse-on");
    await expect(page.locator(".xterm-rows").last()).toContainText("linha-copiavel-um");
    await expect(badge(page)).toHaveCount(0); // o pedido foi ignorado, então não há o que explicar
    await mock(page, "setClipboard", "ANTES");
    expect(await dragOver(page, "linha-copiavel-um")).toBeGreaterThan(0);
    await expect.poll(() => mock<string>(page, "clipboard")).toContain("inha-copiavel");
  });

  await scenario("ligar «Sempre selecionar» com o programa já capturando o mouse passa a selecionar na hora", async (page) => {
    await openSession(page, "web-01");
    await runCmd(page, "mouse-on");
    await expect(page.locator(".xterm-rows").last()).toContainText("linha-copiavel-um");
    expect(await dragOver(page, "linha-copiavel-um")).toBe(0);
    await setTermPref(page, /Sempre selecionar com o mouse/, true);
    expect(await dragOver(page, "linha-copiavel-um")).toBeGreaterThan(0);
  });

  await scenario("selecionar com o mouse por conexão: «Deixar o programa usar o mouse» vence o global ligado", async (page) => {
    await openSession(page, "web-01");
    await setTermPref(page, /Sempre selecionar com o mouse/, true);
    const dlg = await editConn(page, "web-01", "Terminal");
    await dlg.getByLabel("Selecionar com o mouse em programas de tela cheia").selectOption("false");
    await dlg.getByRole("button", { name: "Salvar" }).click();
    await expect.poll(async () => find((await disk(page)).roots, (n) => n.id === "web-01")).toMatchObject({ terminal_force_select: false });
    await runCmd(page, "mouse-on");
    await expect(page.locator(".xterm-rows").last()).toContainText("linha-copiavel-um");
    expect(await dragOver(page, "linha-copiavel-um")).toBe(0);
  });

  // ---- barra lateral mínima (#40) ----
  const sideW = (page: Page) => page.locator("aside.sidebar").evaluate((el) => Math.round(el.getBoundingClientRect().width));
  const dockW = (page: Page) => page.locator("main.dock").evaluate((el) => Math.round(el.getBoundingClientRect().width));

  await scenario("barra lateral: o botão deixa só os ícones, o terminal ganha espaço e a escolha fica lembrada", async (page) => {
    await page.getByText("web-01").first().dblclick();
    await expect(page.locator(".xterm-rows").last()).toContainText("$");
    const openW = await sideW(page);
    const dock0 = await dockW(page);
    expect(openW).toBeGreaterThan(250);
    const colsOf = () => page.locator(".xterm").first().evaluate((el) => el.getBoundingClientRect().width);
    const termW0 = await colsOf();
    await page.getByRole("button", { name: "Deixar a barra lateral mínima" }).click();
    await expect(page.locator(".app.min")).toHaveCount(1);
    expect(await sideW(page)).toBeLessThan(80);
    expect(await dockW(page)).toBeGreaterThan(dock0 + 200);
    // o terminal acompanha o espaço novo
    await expect.poll(colsOf).toBeGreaterThan(termW0 + 200);
    // a árvore e o cofre saem da tela; ficam só os ícones úteis
    await expect(page.locator(".tree")).toBeHidden();
    await expect(page.locator(".vault")).toBeHidden();
    const rail = page.getByRole("navigation", { name: "Barra lateral mínima" });
    for (const n of ["Abrir a barra lateral", "Conexões", "Nova conexão", "Shell local (bash)", "Alternar tema", "Preferências", "Ajuda"]) {
      await expect(rail.getByRole("button", { name: n, exact: true })).toBeVisible();
    }
    // lembrada ao reabrir o app
    await page.reload();
    // com a barra mínima a árvore não aparece, então `ready` (que espera a árvore) não serve: só desbloqueia o cofre
    await expect(page.getByRole("heading", { name: "Desbloquear cofre" })).toBeVisible();
    await unlockVault(page);
    await expect(page.locator(".app.min")).toHaveCount(1);
    await page.getByRole("button", { name: "Abrir a barra lateral" }).click();
    await expect(page.locator(".app.min")).toHaveCount(0);
    expect(await sideW(page)).toBe(openW);
    await expect(page.locator(".tree")).toBeVisible();
    await page.reload();
    await ready(page);
    await expect(page.locator(".app.min")).toHaveCount(0);
  });

  await scenario("barra lateral: Ctrl+Shift+E alterna e Ctrl+Shift+L abre a barra para buscar", async (page) => {
    await page.keyboard.press("Control+Shift+E");
    await expect(page.locator(".app.min")).toHaveCount(1);
    await page.keyboard.press("Control+Shift+E");
    await expect(page.locator(".app.min")).toHaveCount(0);
    await page.keyboard.press("Control+Shift+E");
    await expect(page.locator(".app.min")).toHaveCount(1);
    await page.keyboard.press("Control+Shift+L");
    await expect(page.locator(".app.min")).toHaveCount(0);
    await expect(page.getByPlaceholder("Buscar ou conectar (user@host:porta)")).toBeFocused();
  });

  await scenario("barra lateral mínima: a árvore aparece por cima (sem empurrar o terminal) e abre a conexão", async (page) => {
    await page.getByRole("button", { name: "Deixar a barra lateral mínima" }).click();
    const dock0 = await dockW(page);
    const rail = page.getByRole("navigation", { name: "Barra lateral mínima" });
    // passar o mouse no ícone abre a árvore por cima
    await rail.getByRole("button", { name: "Conexões", exact: true }).hover();
    await expect(page.locator(".tree")).toBeVisible();
    expect(await sideW(page)).toBeLessThan(80);
    expect(await dockW(page)).toBe(dock0);
    // Esc fecha
    await page.getByPlaceholder("Buscar ou conectar (user@host:porta)").focus();
    await page.keyboard.press("Escape");
    await expect(page.locator(".tree")).toBeHidden();
    // clicar abre; abrir uma conexão fecha a sobreposição
    await rail.getByRole("button", { name: "Conexões", exact: true }).click();
    await expect(page.locator(".tree")).toBeVisible();
    await page.getByText("web-01").first().dblclick();
    await expect(page.locator(".xterm-rows").last()).toContainText("$");
    await expect(page.locator(".tree")).toBeHidden();
    // tirar o mouse fecha sozinho
    await rail.getByRole("button", { name: "Conexões", exact: true }).click();
    await expect(page.locator(".tree")).toBeVisible();
    await page.mouse.move(700, 300);
    await expect(page.locator(".tree")).toBeHidden();
    // o botão da própria sobreposição fixa a barra aberta
    await rail.getByRole("button", { name: "Conexões", exact: true }).click();
    await page.getByRole("button", { name: "Manter a barra lateral aberta" }).click();
    await expect(page.locator(".app.min")).toHaveCount(0);
    await expect(page.locator(".tree")).toBeVisible();
  });

  await scenario("barra lateral mínima: o menu de ajuda abre dentro da tela", async (page) => {
    await page.getByRole("button", { name: "Deixar a barra lateral mínima" }).click();
    const rail = page.getByRole("navigation", { name: "Barra lateral mínima" });
    await rail.getByRole("button", { name: "Ajuda", exact: true }).click();
    const item = page.getByRole("menuitem", { name: /Manual do usuário/ });
    await expect(item).toBeVisible();
    const box = (await item.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("Escape");
  });

  // ---- ações rápidas da árvore (#41): conexão com 3 botões, pasta sem nenhum ----
  await scenario("a conexão tem só três botões rápidos (Abrir, Arquivos, Editar) e a pasta nenhum", async (page) => {
    const conn = treeRow(page, "web-01");
    await conn.hover();
    await expect(conn.locator(".row-actions button")).toHaveCount(3);
    for (const t of ["Abrir", "Arquivos (SFTP)", "Editar"]) await expect(conn.getByTitle(t, { exact: true })).toBeVisible();
    const folder = treeRow(page, "Produção");
    await folder.hover();
    await expect(folder.locator(".row-actions")).toHaveCount(0);
  });

  await scenario("o botão Arquivos da conexão abre o painel de arquivos", async (page) => {
    const conn = treeRow(page, "web-01");
    await conn.hover();
    await conn.getByTitle("Arquivos (SFTP)").click();
    await expect(page.getByRole("grid", { name: "Arquivos" })).toBeVisible();
  });

  await scenario("duplo clique numa pasta só a abre/fecha; não abre as conexões", async (page) => {
    const folder = treeRow(page, "Produção");
    await expect(treeRow(page, "web-01")).toBeVisible();
    await folder.dblclick();
    await expect(treeRow(page, "web-01")).toHaveCount(0); // recolheu
    await folder.dblclick();
    await expect(treeRow(page, "web-01")).toBeVisible();
    expect(await page.locator(".dv-tab").count()).toBe(0);
  });

  await scenario("Abrir todas só existe no botão direito da pasta", async (page) => {
    await treeRow(page, "Produção").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Abrir todas", exact: true }).click();
    await expect(page.locator(".dv-tab")).toHaveCount(3);
  });

  await scenario("o botão direito da conexão traz Testar, Duplicar e Excluir", async (page) => {
    await treeRow(page, "web-01").click({ button: "right" });
    for (const t of ["Conectar", "Testar (só autentica)", "Duplicar", "Editar", "Excluir"]) await expect(page.getByRole("menuitem", { name: t, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  });

  // ---- pasta em evidência (#41) ----
  const CLIENTES = [
    folder({ id: "cli-a", name: "Cliente A" }, [
      conn({ id: "cli-a-vpn", name: "a-vpn", host: "10.50.0.1", user: "a", secret_ref: "x" }),
      folder({ id: "cli-a-front", name: "Frontend" }, [conn({ id: "cli-a-nginx", name: "a-nginx", host: "10.50.0.2", user: "a", secret_ref: "x" })]),
    ]),
    folder({ id: "cli-b", name: "Cliente B", defaults: { user: "b", port: 22 } }, [conn({ id: "cli-b-app", name: "b-app", host: "10.60.0.1", user: "b", secret_ref: "x" })]),
    folder({ id: "cli-vazia", name: "Vazia" }, []),
  ];
  const focusBar = (page: Page) => page.getByRole("navigation", { name: "Pasta em evidência" });
  const focusOn = async (page: Page, name: string) => {
    await treeRow(page, name).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Focar nesta pasta", exact: true }).click();
  };

  await scenario("focar uma pasta mostra só o conteúdo dela, com trilha para voltar", async (page) => {
    await focusOn(page, "Cliente A");
    await expect(treeRow(page, "a-vpn")).toBeVisible();
    await expect(treeRow(page, "Cliente B")).toHaveCount(0);
    await expect(treeRow(page, "web-01")).toHaveCount(0);
    await expect(focusBar(page)).toContainText("Todas");
    await expect(focusBar(page).getByRole("button", { name: "Cliente A" })).toHaveAttribute("aria-current", "true");
    await focusOn(page, "Frontend");
    await expect(treeRow(page, "a-nginx")).toBeVisible();
    await expect(treeRow(page, "a-vpn")).toHaveCount(0);
    await focusBar(page).getByRole("button", { name: "Subir um nível" }).click();
    await expect(treeRow(page, "a-vpn")).toBeVisible();
    await focusBar(page).getByRole("button", { name: "Todas" }).click();
    await expect(treeRow(page, "web-01")).toBeVisible();
    await expect(focusBar(page)).toHaveCount(0);
  }, { roots: CLIENTES });

  await scenario("o foco é lembrado ao recarregar e nunca vai para as conexões salvas", async (page) => {
    const antes = JSON.stringify((await disk(page)).roots);
    await focusOn(page, "Cliente B");
    await expect(treeRow(page, "b-app")).toBeVisible();
    expect(JSON.stringify((await disk(page)).roots)).toBe(antes);
    expect(await page.evaluate(() => localStorage.getItem("sshr.tree.focus"))).toBe("cli-b");
    await page.reload();
    await unlockVault(page);
    await expect(treeRow(page, "b-app")).toBeVisible();
    await expect(treeRow(page, "web-01")).toHaveCount(0);
  }, { roots: CLIENTES });

  await scenario("foco numa pasta que não existe mais volta à raiz", async (page) => {
    await page.evaluate(() => localStorage.setItem("sshr.tree.focus", "apagada"));
    await page.reload();
    await ready(page);
    await expect(treeRow(page, "web-01")).toBeVisible();
    await expect(focusBar(page)).toHaveCount(0);
  }, { roots: CLIENTES });

  await scenario("a busca procura só dentro da pasta em foco", async (page) => {
    await focusOn(page, "Cliente A");
    await page.getByPlaceholder(/Buscar ou conectar/).fill("web");
    await expect(treeRow(page, "web-01")).toHaveCount(0);
    await page.getByPlaceholder(/Buscar ou conectar/).fill("nginx");
    await expect(treeRow(page, "a-nginx")).toBeVisible();
  }, { roots: CLIENTES });

  await scenario("a nova conexão cai na pasta em foco", async (page) => {
    await focusOn(page, "Cliente B");
    await page.getByTitle(/^Nova conexão/).first().click();
    const dlg = page.locator(".modal").first();
    await dlg.getByLabel("Nome", { exact: true }).fill("b-novo");
    await dlg.getByLabel("Host", { exact: true }).fill("10.60.0.9");
    await dlg.getByRole("tab", { name: "Acesso" }).click();
    const usr = dlg.locator(".fld", { hasText: "Usuário" });
    await usr.getByRole("checkbox").uncheck();
    await usr.locator("input:not([type=checkbox])").first().fill("b");
    await dlg.getByRole("button", { name: /^Salvar/ }).click();
    await expect(treeRow(page, "b-novo")).toBeVisible();
    const b = find((await disk(page)).roots, (n) => n.id === "cli-b");
    expect(b?.children?.some((c) => c.name === "b-novo")).toBe(true);
  }, { roots: CLIENTES });

  await scenario("pasta em foco vazia mostra aviso com botão para criar", async (page) => {
    await focusOn(page, "Vazia");
    await expect(page.getByText("Esta pasta está vazia.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Criar conexão aqui" })).toBeVisible();
  }, { roots: CLIENTES });

  await scenario("soltar uma conexão num trecho da trilha tira ela da pasta em foco", async (page) => {
    await focusOn(page, "Cliente A");
    await treeRow(page, "a-vpn").dragTo(focusBar(page).getByRole("button", { name: "Todas" }));
    await expect(treeRow(page, "a-vpn")).toHaveCount(0);
    expect((await disk(page)).roots.some((n) => n.id === "cli-a-vpn")).toBe(true);
  }, { roots: CLIENTES });

  await scenario("Alt+→ foca a pasta selecionada e Alt+← sobe um nível", async (page) => {
    await treeRow(page, "Cliente A").click();
    await page.keyboard.press("Alt+ArrowRight");
    await expect(treeRow(page, "a-vpn")).toBeVisible();
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(treeRow(page, "web-01")).toBeVisible();
  }, { roots: CLIENTES });

  await scenario("segurar Shift e arrastar a aba faz o painel flutuar (manual, Sessões)", async (page) => {
    await openSession(page, "web-01");
    await openSession(page, "web-02");
    await expect(page.locator(".dv-resize-container")).toHaveCount(0);
    const tab = page.locator(".dv-tab", { hasText: "web-02" }).first();
    const box = (await tab.boundingBox())!;
    await page.keyboard.down("Shift");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 200, box.y + 240, { steps: 12 });
    await page.mouse.move(box.x + 320, box.y + 300, { steps: 12 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expect(page.locator(".dv-resize-container")).toHaveCount(1);
  });

} finally {
  await browser.close();
  await server.close();
}
console.log(results.join("\n"));
