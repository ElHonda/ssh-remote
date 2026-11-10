export interface QuickTarget {
  user: string;
  host: string;
  port: number;
}

/**
 * Interpreta "user@host", "user@host:2222", "[::1]:22" e a forma colada do terminal
 * "ssh user@host -p 2222". Retorna null se não parecer um destino SSH.
 */
export function parseQuickConnect(input: string): QuickTarget | null {
  let s = input.trim();
  if (!s) return null;

  let port: number | null = null;
  if (/^ssh\s+/i.test(s)) {
    s = s.replace(/^ssh\s+/i, "");
    const p = s.match(/\s-p\s*(\d+)\b|^-p\s*(\d+)\s+/);
    if (p) {
      port = Number(p[1] ?? p[2]);
      s = s.replace(p[0], " ").trim();
    }
    s = s.split(/\s+/).find((t) => !t.startsWith("-")) ?? "";
  }
  if (!s || /\s/.test(s)) return null;

  let user = "";
  const at = s.lastIndexOf("@");
  if (at >= 0) {
    user = s.slice(0, at);
    s = s.slice(at + 1);
    if (!user) return null;
  }

  let host = s;
  const v6 = s.match(/^\[([^\]]+)\](?::(\d+))?$/);
  if (v6) {
    host = v6[1];
    if (v6[2]) port = Number(v6[2]);
  } else if (/^[^:]+:\d+$/.test(s)) {
    const i = s.lastIndexOf(":");
    host = s.slice(0, i);
    port = Number(s.slice(i + 1));
  }

  if (!host || !/^[A-Za-z0-9._:-]+$/.test(host)) return null;
  const finalPort = port ?? 22;
  if (!Number.isInteger(finalPort) || finalPort < 1 || finalPort > 65535) return null;
  return { user, host, port: finalPort };
}

/** Só `user@host...` ou `ssh ...` contam como pedido de conexão; texto solto é busca. */
export const looksLikeQuickConnect = (input: string): boolean =>
  /^ssh\s+\S/i.test(input.trim()) || (input.includes("@") && parseQuickConnect(input) !== null);
