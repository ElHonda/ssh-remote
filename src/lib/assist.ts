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

// ---------------------------------------------------------------------------------------------
// Autocompletar com Ctrl+Espaço: uma lista que se refina enquanto você digita.
// ---------------------------------------------------------------------------------------------

/** Ctrl+Espaço (sem Shift, Alt nem Meta): abre o autocompletar (e, com a lista aberta, alterna o modo). */
export function isCtrlSpace(k: KeyLike): boolean {
  return k.ctrlKey && !k.altKey && !k.metaKey && !k.shiftKey && (k.key === " " || k.key === "Spacebar");
}

export interface CompleteState {
  /** Candidatos (todos continuam o texto já digitado). */
  items: readonly string[];
  /** O escolhido. */
  index: number;
  /** O que já está digitado na linha. */
  text: string;
}

export interface CompleteDecision {
  /** true = o terminal não deve processar a tecla. */
  consume: boolean;
  /** O que enviar à sessão (só o que falta para o comando escolhido). */
  send?: string;
  /** A lista deve fechar. */
  close: boolean;
  index: number;
  /** Ctrl+Espaço com a lista aberta: alternar entre «mais recentes» e «mais usados». */
  toggleSort?: boolean;
}

/**
 * O que fazer com uma tecla com a lista do autocompletar aberta. Enter, Tab e → **completam** (inserem o que
 * falta, sem executar); ↑ ↓ escolhem; Esc fecha; letras e Backspace seguem para o shell e a lista se refina.
 * Qualquer outra tecla de edição (setas laterais, Home, End, Delete, atalhos com Ctrl/Alt) fecha a lista.
 */
export function decideComplete(k: KeyLike, st: CompleteState): CompleteDecision {
  const keep = { consume: false, close: false, index: st.index } as const;
  if (isCtrlSpace(k)) return { consume: true, close: false, index: 0, toggleSort: true };
  if (MODIFIER_KEYS.has(k.key)) return keep;
  const last = st.items.length - 1;
  if (k.ctrlKey || k.altKey || k.metaKey) return { consume: false, close: true, index: 0 };
  switch (k.key) {
    case "ArrowDown": return { consume: true, close: false, index: Math.min(st.index + 1, last) };
    case "ArrowUp": return { consume: true, close: false, index: Math.max(st.index - 1, 0) };
    case "PageDown": return { consume: true, close: false, index: Math.min(st.index + 5, last) };
    case "PageUp": return { consume: true, close: false, index: Math.max(st.index - 5, 0) };
    case "Enter":
    case "Tab":
    case "ArrowRight": {
      const item = st.items[Math.min(Math.max(st.index, 0), last)];
      if (item === undefined || !item.startsWith(st.text)) return { consume: true, close: true, index: 0 };
      return { consume: true, close: true, index: 0, send: item.slice(st.text.length) };
    }
    case "Escape": return { consume: true, close: true, index: 0 };
    case "Backspace": return keep;
    default:
      // Caractere digitável: vai para o shell e a lista se refina. O resto (←, Home, End, Delete…) fecha.
      return k.key.length === 1 ? keep : { consume: false, close: true, index: 0 };
  }
}
