/**
 * Programas de tela cheia (sbx claude, vim, tmux, htop…) conversam com o terminal por sequências de controle.
 * Aqui ficam as regras de duas delas:
 *  - **OSC 52**: o programa pede para gravar texto na área de transferência (`ESC ] 52 ; c ; <base64> BEL`).
 *    Só a **gravação** é atendida; o pedido de leitura (`?`) nunca, para um servidor não ler o que o usuário copiou.
 *  - **Relato de mouse** (`CSI ? 1000 h`…): o programa passa a receber os cliques, e o terminal deixa de selecionar.
 */

/** Limite do texto copiado por um programa (já decodificado). Acima disso o pedido é recusado. */
export const MAX_OSC52_BYTES = 1024 * 1024;

export type Osc52Result =
  | { ok: true; text: string }
  | { ok: false; reason: "read" | "empty" | "invalid" | "too-large" };

/** Interpreta o dado de um OSC 52 (`Pc;Pd`). Só aceita gravação válida: base64 estrito e UTF-8 bem formado. */
export function parseOsc52(data: string): Osc52Result {
  const i = data.indexOf(";");
  if (i < 0) return { ok: false, reason: "invalid" };
  const payload = data.slice(i + 1);
  if (payload === "?") return { ok: false, reason: "read" };
  if (payload === "") return { ok: false, reason: "empty" };
  // 4 caracteres de base64 viram até 3 bytes: recusa antes de decodificar se já passa do limite.
  if (payload.length > Math.ceil((MAX_OSC52_BYTES * 4) / 3) + 4) return { ok: false, reason: "too-large" };
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(payload) || payload.replace(/=+$/, "").length % 4 === 1) return { ok: false, reason: "invalid" };
  let bytes: Uint8Array;
  try {
    const bin = atob(payload);
    bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (bytes.length > MAX_OSC52_BYTES) return { ok: false, reason: "too-large" };
  try {
    // UTF-8 de verdade (atob sozinho devolve Latin-1 e estraga acentos e emojis).
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text ? { ok: true, text } : { ok: false, reason: "empty" };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

/** Modos DEC de relato de mouse: X10, normal, realce, botão, qualquer movimento, UTF-8, SGR, urxvt e SGR-pixels. */
export const MOUSE_REPORT_MODES: readonly number[] = [9, 1000, 1001, 1002, 1003, 1005, 1006, 1015, 1016];

type Param = number | number[];
const num = (p: Param): number => (Array.isArray(p) ? (p[0] ?? 0) : p);

/** O `CSI ? … h/l` só mexe em modos de relato de mouse? (Misturado com outros modos não é interceptado.) */
export function onlyMouseModes(params: readonly Param[]): boolean {
  return params.length > 0 && params.every((p) => MOUSE_REPORT_MODES.includes(num(p)));
}

/** Preferência efetiva: a da conexão, se ela escolheu; senão a global. */
export function effectiveFlag(own: boolean | null | undefined, global: boolean): boolean {
  return typeof own === "boolean" ? own : global;
}

/** Desliga todo o relato de mouse (usado ao ligar «sempre selecionar» com um programa já capturando o mouse). */
export const MOUSE_REPORT_OFF = `\x1b[?${MOUSE_REPORT_MODES.join("l\x1b[?")}l`;
