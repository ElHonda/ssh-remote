/**
 * Downloads da página inicial: lê a última release PUBLICADA (rascunhos ficam de fora) e separa os arquivos por sistema.
 * A consulta acontece na geração do site (no CI), nunca no navegador do visitante: nada de chamada externa na página.
 */
export type Os = "windows" | "linux" | "macos";

export interface Asset {
  name: string;
  url: string;
  size: number;
}

export interface ReleaseInfo {
  tag: string;
  url: string;
  assets: Asset[];
}

export interface Download {
  asset: Asset;
  /** Nome amigável do formato. */
  label: string;
}

export interface OsDownloads {
  os: Os;
  title: string;
  downloads: Download[];
  /** `SHA256SUMS-<sistema>.txt`, se a release trouxer. */
  checksums?: Asset;
}

export const OS_TITLE: Record<Os, string> = { windows: "Windows", linux: "Linux", macos: "macOS" };

/** Como cada arquivo da release se chama na página; a ordem dentro do sistema é a ordem desta lista. */
const KINDS: { os: Os; re: RegExp; label: string }[] = [
  { os: "windows", re: /_x64-setup\.exe$/i, label: "Instalador (.exe)" },
  { os: "windows", re: /\.msi$/i, label: "Instalador MSI" },
  { os: "windows", re: /portable\.exe$/i, label: "Executável portátil (.exe)" },
  { os: "linux", re: /\.AppImage$/i, label: "AppImage" },
  { os: "linux", re: /\.deb$/i, label: "Debian e Ubuntu (.deb)" },
  { os: "linux", re: /\.rpm$/i, label: "Fedora e RHEL (.rpm)" },
  { os: "macos", re: /\.dmg$/i, label: "Disco (.dmg)" },
  { os: "macos", re: /\.app\.zip$/i, label: "Aplicativo (.app.zip)" },
];

/** Agrupa os arquivos da release por sistema, na ordem do `KINDS`; sistemas sem arquivo ficam sem downloads. */
export function groupDownloads(release: ReleaseInfo | null): OsDownloads[] {
  return (["windows", "linux", "macos"] as Os[]).map((os) => {
    const downloads: Download[] = [];
    for (const k of KINDS.filter((x) => x.os === os)) {
      for (const asset of release?.assets ?? []) if (k.re.test(asset.name) && !downloads.some((d) => d.asset === asset)) downloads.push({ asset, label: k.label });
    }
    const checksums = release?.assets.find((a) => a.name.toLowerCase() === `sha256sums-${os}.txt`);
    return { os, title: OS_TITLE[os], downloads, ...(checksums ? { checksums } : {}) };
  });
}

interface ApiRelease {
  tag_name: string;
  html_url: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: { name: string; browser_download_url: string; size: number }[];
}

/** Interpreta a resposta de `releases/latest` (recusa rascunho e pré-lançamento, que essa rota nem devolve). */
export function parseRelease(json: unknown): ReleaseInfo | null {
  const r = json as ApiRelease | null;
  if (!r || typeof r.tag_name !== "string" || r.draft || r.prerelease) return null;
  const assets = (r.assets ?? []).filter((a) => typeof a.name === "string" && /^https:\/\//.test(a.browser_download_url)).map((a) => ({ name: a.name, url: a.browser_download_url, size: a.size }));
  return { tag: r.tag_name, url: r.html_url, assets };
}

/** Última release publicada do repositório, ou `null` se a consulta falhar (a página cai no link genérico das releases). */
export async function fetchLatestRelease(repo: string, token?: string, fetchImpl: typeof fetch = fetch): Promise<ReleaseInfo | null> {
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { accept: "application/vnd.github+json", "user-agent": "ssh-remote-site", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    return parseRelease(await res.json());
  } catch {
    return null;
  }
}

export const humanSize = (bytes: number): string => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(0)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
