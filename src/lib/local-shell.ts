/** Id reservado do terminal local (não é uma conexão salva; o backend reconhece o mesmo id). */
export const LOCAL_SHELL_ID = "local:shell";

export const isLocalShellId = (id: string | undefined | null): boolean => id === LOCAL_SHELL_ID;

/** O que o backend informa sobre o shell local deste sistema. */
export interface LocalShellInfo {
  id: string;
  label: string;
  os: "windows" | "macos" | "linux";
}

/** Texto do menu, da dica do botão e do título da aba: muda conforme o sistema. */
export function localShellTitle(info: Pick<LocalShellInfo, "label" | "os">): string {
  return info.os === "windows" ? `Terminal local (${info.label})` : `Shell local (${info.label})`;
}
