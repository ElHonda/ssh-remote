import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";

/**
 * Área de transferência. Usa o plugin do Tauri (confiável no Windows, sem pedido de permissão do
 * WebView) e cai para a API do navegador se o plugin não estiver disponível (ex.: modo web).
 */
export async function copyText(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    await writeText(text);
    return true;
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
}

export async function pasteText(): Promise<string> {
  try {
    return (await readText()) ?? "";
  } catch {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return "";
    }
  }
}
