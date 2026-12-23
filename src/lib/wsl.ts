/** Uma distribuição do WSL, como o backend a descobre (`wsl.exe -l -v`). */
export interface WslDistro {
  name: string;
  default: boolean;
  running: boolean;
  version: number | null;
}

export interface WslInfo {
  available: boolean;
  distros: WslDistro[];
  note: string | null;
}

/** Nome aceitável para uma distribuição (o mesmo critério do backend; o nome nunca passa por shell). */
export const validDistroName = (n: string): boolean =>
  n.length > 0 && n.length <= 128 && /^[\p{L}\p{N}\-_. ]+$/u.test(n) && n === n.trim();

/** O id da origem dos arquivos para uma distro (o backend entende `wsl:<distro>` como `local`). */
export const wslEndpoint = (distro: string): string => `wsl:${distro}`;
export const isWslEndpoint = (id: string): boolean => id.startsWith("wsl:");

/** Texto de uma distro na lista de escolha («Ubuntu (padrão, em execução, WSL 2)»). */
export function distroLabel(d: WslDistro): string {
  const tags = [d.default ? "padrão" : "", d.running ? "em execução" : "parada", d.version ? `WSL ${d.version}` : ""].filter(Boolean);
  return `${d.name} (${tags.join(", ")})`;
}
