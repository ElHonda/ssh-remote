/**
 * OSC 7 («file://host/pasta»): alguns shells informam ao terminal a pasta atual (o app só **lê** isso; não
 * configura nada no servidor). Devolve o caminho (`/home/ana/meu projeto`) ou null se não for uma pasta válida.
 */
export function parseOsc7(data: string): string | null {
  const m = /^file:\/\/[^/]*(\/.*)$/.exec(data.trim());
  if (!m) return null;
  let path: string;
  try { path = decodeURIComponent(m[1]); } catch { return null; }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(path) || path.length > 4096) return null;
  return path;
}
