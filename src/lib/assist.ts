/**
 * Decisão das teclas do assistente de comandos: o que fazer com →, ↑, ↓, Enter e Esc quando há uma
 * sugestão do histórico na linha. Pura, para ser testada sem terminal. O assistente **só envia as
 * teclas que faltam** (o mesmo que o usuário digitaria); nunca escreve nada além disso no servidor.
 */

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export interface AssistContext {
  /** O assistente está ligado? */
  enabled: boolean;
  /** A linha é confiável (digitação linear, sem segredo, em um shell)? */
  active: boolean;
  /** O que já está digitado na linha. */
  text: string;
  /** Comandos do histórico que continuam o texto (do mais recente ao mais antigo). */
  matches: readonly string[];
  /** O usuário apertou ↑ e está escolhendo entre os `matches`? */
  cycling: boolean;
  /** Item escolhido em `matches` (só vale com `cycling`). */
  index: number;
  /** Prévia: o ↑ abre a lista de comandos lembrados (com algo digitado ou na linha vazia). Desligado, o ↑ sempre vai ao shell. */
  upList?: boolean;
}

export interface KeyDecision {
  /** true = o terminal não deve processar esta tecla (o assistente a tratou). */
  consume: boolean;
  /** Teclas a enviar à sessão (o complemento do comando, e o Enter quando for o caso). */
  send?: string;
  /** Estado da escolha depois da tecla. */
  cycling: boolean;
  index: number;
}

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "AltGraph", "NumLock", "ScrollLock"]);

/** O que mostrar em texto fantasma depois do cursor (o complemento do comando escolhido), ou "" se nada. */
export function ghostSuffix(ctx: Pick<AssistContext, "enabled" | "active" | "text" | "matches" | "cycling" | "index">): string {
  if (!ctx.enabled || !ctx.active || (ctx.text === "" && !ctx.cycling)) return "";
  const candidate = ctx.matches[ctx.cycling ? ctx.index : 0];
  return candidate !== undefined && candidate.startsWith(ctx.text) ? candidate.slice(ctx.text.length) : "";
}

export function decideKey(k: KeyLike, ctx: AssistContext): KeyDecision {
  const pass = (cycling = ctx.cycling, index = ctx.index): KeyDecision => ({ consume: false, cycling, index });
  if (!ctx.enabled || !ctx.active || (ctx.text === "" && !ctx.upList) || ctx.matches.length === 0) return pass(false, 0);
  if (MODIFIER_KEYS.has(k.key)) return pass(); // Shift, Ctrl… sozinhos não encerram a escolha
  if (k.ctrlKey || k.altKey || k.metaKey) return pass(false, 0); // atalhos do shell/do app: a escolha termina
  const last = ctx.matches.length - 1;
  const idx = Math.min(Math.max(ctx.index, 0), last);
  const suffix = ghostSuffix(ctx);

  switch (k.key) {
    case "ArrowUp":
      if (k.shiftKey || !ctx.upList) return pass(false, 0);
      return { consume: true, cycling: true, index: ctx.cycling ? Math.min(idx + 1, last) : 0 };
    case "ArrowDown":
      if (!ctx.cycling || k.shiftKey) return pass(false, 0);
      return idx === 0 ? { consume: true, cycling: false, index: 0 } : { consume: true, cycling: true, index: idx - 1 };
    case "ArrowRight":
      if (k.shiftKey || suffix === "") return pass(false, 0);
      return { consume: true, send: suffix, cycling: false, index: 0 };
    case "Enter":
      if (!ctx.cycling || suffix === "") return pass(false, 0);
      return { consume: true, send: suffix + "\r", cycling: false, index: 0 };
    case "Escape":
      if (!ctx.cycling) return pass(false, 0);
      return { consume: true, cycling: false, index: 0 };
    default:
      return pass(false, 0); // qualquer outra tecla (digitar, Backspace, Tab…) encerra a escolha e segue para o shell
  }
}
