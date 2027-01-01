import { expect, type Locator, type Page } from "@playwright/test";
import { VAULT_PASSWORD } from "./seeds";

/** Linha da árvore de conexões pelo nome. */
export const treeRow = (page: Page, name: string): Locator => page.locator('[role="treeitem"]', { hasText: name }).first();

export const modal = (page: Page): Locator => page.locator(".modal").first();

/** Cria o cofre (primeira execução). */
export async function createVault(page: Page, password = VAULT_PASSWORD): Promise<void> {
  await page.getByPlaceholder("Senha", { exact: true }).fill(password);
  await page.getByPlaceholder("Repita a senha").fill(password);
  await page.getByRole("button", { name: "Criar cofre" }).click();
  await expect(page.locator(".vault")).toContainText("Aberto");
}

/** Desbloqueia o cofre (execuções seguintes). */
export async function unlockVault(page: Page, password = VAULT_PASSWORD): Promise<void> {
  await page.getByPlaceholder("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Desbloquear" }).click();
  await expect(page.locator(".vault")).toContainText("Aberto");
}

/** Abre o app já usado e desbloqueado, pronto para as capturas. */
export async function ready(page: Page): Promise<void> {
  await expect(page.getByRole("heading", { name: "Desbloquear cofre" })).toBeVisible();
  await unlockVault(page);
  await expect(treeRow(page, "web-01")).toBeVisible();
}

/** Duplo clique numa conexão e espera o prompt do terminal. */
export async function openSession(page: Page, name: string): Promise<void> {
  await treeRow(page, name).dblclick();
  await expect(page.locator(".dv-tab", { hasText: name }).first()).toBeVisible();
  await expect(page.locator(".xterm-rows").last()).toContainText(":~$");
}

/** Digita um comando no terminal ativo e espera o texto esperado na saída. */
export async function typeCommand(page: Page, command: string, expected?: string): Promise<void> {
  const term = page.locator(".xterm").last();
  await term.click();
  await page.keyboard.type(command, { delay: 15 });
  await page.keyboard.press("Enter");
  if (expected) await expect(page.locator(".xterm-rows").last()).toContainText(expected);
}

export const statusBar = (page: Page): Locator => page.locator(".status .text");

/** Campo de texto de um formulário pelo rótulo visível (os rótulos com “Herdar da pasta” não são <label>). */
export const field = (scope: Locator, label: string): Locator =>
  scope.locator(".fld", { hasText: label }).locator("input:not([type=checkbox]), select").first();

export const labeled = (scope: Locator, label: string): Locator => scope.getByLabel(label, { exact: true });

/** Abre o menu de um item (passa o mouse e clica numa ação pelo título). */
export async function rowAction(page: Page, name: string, action: string): Promise<void> {
  const row = treeRow(page, name);
  await row.hover();
  // Só Abrir, Arquivos e Editar (e só em conexões) têm botão na linha; o resto fica no botão direito.
  const button = row.getByTitle(action, { exact: true });
  if (await button.count()) return button.click();
  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: action, exact: true }).click();
}

/** Cria uma conexão pelo diálogo, preenchendo só o essencial. */
export async function createConnection(page: Page, c: { name: string; host: string; user: string; password: string; port?: number; connect?: boolean }): Promise<void> {
  await page.getByTitle("Nova conexão").click();
  const dlg = modal(page);
  await expect(dlg.getByRole("heading", { name: "Nova conexão" })).toBeVisible();
  await labeled(dlg, "Nome").fill(c.name);
  await labeled(dlg, "Host").fill(c.host);
  await field(dlg, "Usuário").fill(c.user);
  if (c.port) await field(dlg, "Porta").fill(String(c.port));
  await dlg.locator('input[type="password"]').fill(c.password);
  if (c.connect) await dlg.getByLabel("Conectar ao salvar").check();
  await dlg.getByRole("button", { name: /^Salvar/ }).click();
  await expect(dlg).toBeHidden();
}

/**
 * Responde ao seletor de arquivos do aplicativo (`.file-picker`): digita o caminho no campo «Caminho» e confirma.
 * Arquivo: o Enter já escolhe; pasta: o Enter vai até ela e «Escolher pasta» a escolhe; gravar: preenche o nome e «Salvar».
 */
export async function answerPicker(page: Page, path: string): Promise<void> {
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
  }
  await expect(picker).toHaveCount(0);
}
