import type { IDecoration, IDisposable, IMarker, Terminal } from "@xterm/xterm";
import type { CommandAssistMode } from "../types";
import { CommandHistory, type CommandSort, type GroupedCommand } from "./command-history";
import { decideComplete, decideKey, ghostSuffix, isCtrlSpace } from "./assist";
import { LineTracker } from "./line-tracker";
import { endsWithSecretPrompt, looksLikeShellPrompt } from "./secrets";

/** A lista de escolha (↑) que a tela mostra. */
export interface AssistView {
  /** Comandos candidatos, do mais recente ao mais antigo. */
  matches: readonly string[];
  /** O escolhido. */
  index: number;
  /** Onde pôr a lista: junto à linha do cursor (px a partir do topo do terminal), abaixo ou acima dela. */
  anchor?: { y: number; above: boolean };
  /** "up" = escolha com ↑ (Enter executa); "complete" = autocompletar com Ctrl+Espaço (Enter só completa). */
  kind?: "up" | "complete";
  /** Autocompletar: de onde vem cada item (conexões e total de usos), na mesma ordem de `matches`. */
  details?: readonly string[];
  /** Autocompletar: como a lista está ordenada. */
  sort?: CommandSort;
}

export interface AssistOptions {
  mode: () => CommandAssistMode;
  /** Escopo onde se grava: o id da conexão. */
  scope: () => string;
  /** Sugerir a partir de todas as conexões (não só desta)? */
  global: () => boolean;
  /** Prévia: ↑ abre a lista de comandos lembrados (digitado ou linha vazia); desligado, o ↑ vai ao shell. */
  upList: () => boolean;
  /** Ordem das sugestões: mais recentes ou mais usados. */
  sort: () => CommandSort;
  /** O usuário alternou a ordem na lista (Ctrl+Espaço de novo): guardar a escolha. */
  onSortChange: (sort: CommandSort) => void;
  /** Nome da conexão de um escopo do histórico (para mostrar de onde vem cada comando). */
  scopeLabel: (scope: string) => string;
  /** Envia teclas à sessão (e à transmissão): o mesmo caminho da digitação. */
  send: (data: string) => void;
  history: CommandHistory;
  /** A lista de escolha mudou (null = fechada). */
  onView: (view: AssistView | null) => void;
  /** Uma dica explicando por que o assistente não agiu (null = some). */
  onNote: (note: string | null) => void;
}

/** Quantas linhas de saída lemos do fim para reconhecer um pedido de senha. */
const TAIL_CHARS = 240;

/**
 * Assistente de comandos de um terminal: acompanha a linha digitada, lembra os comandos, mostra a
 * sugestão em texto fantasma depois do cursor e deixa escolher entre os comandos com o mesmo prefixo
 * com ↑. Tudo no cliente: **só envia as teclas que faltam** (o que o usuário digitaria) e nunca
 * escreve nada além disso no servidor.
 */
export class TerminalAssist implements IDisposable {
  readonly tracker = new LineTracker();
  private cycling = false;
  /** Autocompletar (Ctrl+Espaço) aberto: candidatos agrupados por comando, de todas as conexões. */
  private complete: { items: GroupedCommand[]; index: number } | null = null;
  /** Ordem escolhida na própria lista, valendo até a preferência salva alcançar. */
  private sortLocal: CommandSort | null = null;
  private index = 0;
  private matches: string[] = [];
  private tail = "";
  private deco: IDecoration | undefined;
  private marker: IMarker | undefined;
  private raf = 0;
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  /** O que havia antes do cursor quando a linha começou (para explicar um prompt não reconhecido). */
  private promptSeen = "";
  private readonly subs: IDisposable[] = [];
  private readonly decoder = new TextDecoder();

  constructor(private readonly term: Terminal, private readonly opts: AssistOptions) {
    // A sugestão acompanha o cursor depois que o eco do servidor chega.
    this.subs.push(this.term.onWriteParsed(() => this.schedule()), this.term.onCursorMove(() => this.schedule()));
  }

  private get enabled(): boolean {
    return this.opts.mode() !== "off";
  }

  private get alternate(): boolean {
    return this.term.buffer.active.type === "alternate";
  }

  /** Texto da linha do cursor até o cursor (o prompt, antes de digitar). */
  private promptText(): string {
    const b = this.term.buffer.active;
    return b.getLine(b.baseY + b.cursorY)?.translateToString(true, 0, b.cursorX) ?? "";
  }

  /**
   * O usuário digitou (ou colou) `data`. Também é chamado com o que o próprio assistente enviou, para a
   * linha acompanhada continuar igual à do servidor.
   */
  onInput(data: string, fromAssist = false): void {
    if (!this.enabled) { this.tracker.reset(); this.clear(); return; }
    if (this.alternate) { this.tracker.reset(); this.clear(); return; } // vim, less, htop…: não é um shell
    if (!fromAssist) {
      this.setCycling(false, 0);
      // A dica some quando você digita de verdade; o próprio ↑ (uma sequência de escape) não a apaga.
      // eslint-disable-next-line no-control-regex
      if (/[^\x00-\x1f\x7f]/.test(data.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b./g, ""))) this.note(null);
    }
    // No começo de uma linha, o que está antes do cursor precisa parecer o prompt de um shell.
    if (this.tracker.text === "" && /[^\r\n\x00-\x1f\x7f]/.test(data)) {
      this.promptSeen = this.promptText();
      this.tracker.markForeign(!looksLikeShellPrompt(this.promptSeen));
    }
    for (const cmd of this.tracker.feed(data)) this.opts.history.add(this.opts.scope(), cmd);
    if (this.complete && !fromAssist) {
      // Digitar (ou Backspace) refina a lista; Enter, setas e outras sequências de controle a fecham.
      // eslint-disable-next-line no-control-regex
      if (/[\x00-\x1f]/.test(data)) this.closeComplete(); else this.refreshComplete();
    }
    this.recompute();
    this.schedule();
  }

  /** Saída do servidor: reconhece um pedido de senha (o que se digita depois não tem eco). */
  onOutput(data: string | Uint8Array): void {
    const text = typeof data === "string" ? data : this.decoder.decode(data);
    this.tail = (this.tail + text).slice(-TAIL_CHARS);
    if (this.enabled && endsWithSecretPrompt(this.tail)) this.tracker.markSecretPrompt();
    this.schedule();
  }

  /** Para `attachCustomKeyEventHandler`: devolve false quando o assistente tratou a tecla. */
  onKey(e: KeyboardEvent): boolean {
    if (e.type !== "keydown" || !this.enabled || this.alternate) return true;
    if (isCtrlSpace(e)) { e.preventDefault(); this.onCtrlSpace(); this.schedule(); return false; }
    if (this.complete) {
      const c = decideComplete(e, { items: this.complete.items.map((i) => i.c), index: this.complete.index, text: this.tracker.text });
      if (c.close) this.closeComplete(); else this.complete.index = c.index;
      this.emitView();
      this.schedule();
      if (!c.consume) return true;
      e.preventDefault();
      if (c.send) this.opts.send(c.send);
      return false;
    }
    const d = decideKey(e, {
      enabled: true, active: this.tracker.active, text: this.tracker.text,
      matches: this.matches, cycling: this.cycling, index: this.index, upList: this.opts.upList(),
    });
    this.setCycling(d.cycling, d.index);
    if (!d.consume) {
      // ↑ com algo digitado e o assistente sem agir: diz por quê (em vez de o ↑ "não funcionar" sem explicação).
      if (e.key === "ArrowUp" && this.opts.upList() && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey && this.tracker.dirty) this.explainPassThrough();
      this.schedule();
      return true;
    }
    e.preventDefault();
    if (d.send) this.opts.send(d.send);
    this.schedule();
    return false;
  }

  /** Posição da linha do cursor dentro do terminal, para encostar a lista nela. */
  private anchor(): AssistView["anchor"] {
    const el = this.term.element;
    const rows = el?.querySelector<HTMLElement>(".xterm-rows");
    if (!el || !rows || this.term.rows <= 0) return undefined;
    const cell = rows.clientHeight / this.term.rows;
    const top = 8 + this.term.buffer.active.cursorY * cell; // 8 = respiro do terminal
    const below = top + cell + 6; // 6 px de folga para não cobrir a base da linha do cursor
    return { y: below, above: below + 190 > el.clientHeight && top > 190 };
  }

  private view(): AssistView | null {
    if (this.complete) {
      const sort = this.sort();
      return {
        kind: "complete", matches: this.complete.items.map((i) => i.c), index: this.complete.index, anchor: this.anchor(), sort,
        details: this.complete.items.map((i) => this.detail(i)),
      };
    }
    return this.cycling ? { kind: "up", matches: this.matches, index: this.index, anchor: this.anchor() } : null;
  }

  private emitView() {
    this.opts.onView(this.view());
  }

  private sort(): CommandSort {
    if (this.sortLocal !== null && this.sortLocal === this.opts.sort()) this.sortLocal = null; // a preferência salva alcançou
    return this.sortLocal ?? this.opts.sort();
  }

  /** «web-01, web-02 · 4×»: de onde vem o comando (as duas primeiras conexões) e quantas vezes foi usado. */
  private detail(g: GroupedCommand): string {
    const names = [...new Set(g.scopes.map((s) => this.opts.scopeLabel(s)))];
    const shown = names.slice(0, 2).join(", ") + (names.length > 2 ? ` +${names.length - 2}` : "");
    return `${shown} · ${g.n}×`;
  }

  /** Candidatos do autocompletar para o texto atual: de todas as conexões, agrupados por comando. */
  private completions(): GroupedCommand[] {
    const text = this.tracker.text;
    return this.opts.history.grouped(text, 30, text === "", this.sort());
  }

  private closeComplete() {
    this.complete = null;
  }

  private refreshComplete() {
    if (!this.complete) return;
    const items = this.tracker.active ? this.completions() : [];
    if (items.length === 0) this.complete = null;
    else this.complete = { items, index: 0 };
    this.emitView();
  }

  /** Ctrl+Espaço: abre o autocompletar; com ele aberto, alterna entre «mais recentes» e «mais usados». */
  private onCtrlSpace() {
    if (this.complete) {
      const next: CommandSort = this.sort() === "recent" ? "frequent" : "recent";
      this.sortLocal = next;
      this.opts.onSortChange(next);
      this.refreshComplete();
      return;
    }
    const why = this.inactiveReason();
    if (why) return this.note(why);
    const text = this.tracker.text;
    if (text === "" && !looksLikeShellPrompt(this.promptText())) {
      return this.note(`Autocompletar pausado: o prompt «${this.clip(this.promptText().trim())}» não parece o de um shell.`);
    }
    const items = this.completions();
    if (items.length === 0) {
      return this.note(text === ""
        ? "Ainda não há comandos lembrados. Eles aparecem aqui conforme você os digita nas sessões."
        : `Nenhum comando lembrado começa com «${this.clip(text)}». O assistente só conhece o que você digitou neste aplicativo; o histórico do servidor não é lido.`);
    }
    this.note(null);
    this.setCycling(false, 0); // a lista do ↑ fecha
    this.complete = { items, index: 0 };
    this.emitView();
  }

  private clip(s: string, n = 40): string {
    return s.length > n ? `…${s.slice(-n)}` : s;
  }

  /** Por que o assistente não está agindo nesta linha (null = está agindo). */
  private inactiveReason(): string | null {
    const t = this.tracker;
    if (t.secret) return "Assistente pausado: esta linha é a resposta a um pedido de senha.";
    if (t.foreign) return `Assistente pausado nesta linha: o prompt «${this.clip(this.promptSeen.trim())}» não parece o de um shell.`;
    if (!t.trusted) return `Assistente pausado nesta linha: o app perdeu o controle da linha${t.lostBy ? ` por «${t.lostBy}»` : ""} (setas, Tab e atalhos de edição mudam a linha no servidor sem o app ver). Apague a linha (Ctrl+C) para voltar.`;
    return null;
  }

  /** Mostra por que o ↑ foi para o shell, com o que o app enxergou. */
  private explainPassThrough() {
    const t = this.tracker;
    let why = this.inactiveReason();
    if (!why && this.matches.length === 0) why = `Nenhum comando lembrado começa com «${this.clip(t.text)}». O assistente só conhece o que você digitou neste aplicativo; o histórico do servidor não é lido.`;
    this.note(why);
  }

  private note(text: string | null) {
    clearTimeout(this.noteTimer);
    this.opts.onNote(text);
    if (text) this.noteTimer = setTimeout(() => this.opts.onNote(null), 7000);
  }

  private setCycling(cycling: boolean, index: number) {
    this.cycling = cycling;
    this.index = index;
    this.opts.onView(this.view());
  }

  /** Linha vazia só vale com a prévia ligada e o que está antes do cursor parecendo um prompt de shell. */
  private emptyLineOk(): boolean {
    return this.opts.upList() && looksLikeShellPrompt(this.promptText());
  }

  private recompute() {
    const empty = this.tracker.text === "";
    const allow = empty && this.emptyLineOk();
    this.matches = !this.tracker.active || (empty && !allow) ? []
      : this.opts.global() ? this.opts.history.matchesAll(this.tracker.text, 20, allow, this.sort())
      : this.opts.history.matches(this.opts.scope(), this.tracker.text, 20, allow, this.sort());
    if (this.matches.length === 0 && this.cycling) this.setCycling(false, 0);
    else if (this.cycling) this.index = Math.min(this.index, this.matches.length - 1);
  }

  private schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); });
  }

  private clear() {
    this.deco?.dispose();
    this.deco = undefined;
    this.marker?.dispose();
    this.marker = undefined;
  }

  /** Desenha o texto fantasma depois do cursor, na célula certa (o xterm cuida da posição). */
  private render() {
    this.clear();
    if (!this.enabled || this.alternate) return;
    this.recompute();
    if (this.cycling) this.opts.onView(this.view());
    let suffix = ghostSuffix({ enabled: true, active: this.tracker.active, text: this.tracker.text, matches: this.matches, cycling: this.cycling, index: this.index });
    if (this.complete) {
      // Com o autocompletar aberto, o texto cinza mostra o que falta para o item escolhido.
      const pick = this.complete.items[this.complete.index]?.c ?? "";
      suffix = this.tracker.active && pick.startsWith(this.tracker.text) ? pick.slice(this.tracker.text.length) : "";
    }
    if (suffix === "") return;
    const b = this.term.buffer.active;
    const room = this.term.cols - b.cursorX;
    if (room <= 0) return;
    suffix = [...suffix].slice(0, room).join(""); // nunca passa da borda (não quebra linha)
    const marker = this.term.registerMarker(0);
    if (!marker) return;
    const deco = this.term.registerDecoration({ marker, x: b.cursorX, width: [...suffix].length, layer: "top" });
    if (!deco) { marker.dispose(); return; }
    deco.onRender((el) => {
      el.classList.add("cmd-ghost");
      el.dataset.ghost = suffix;
      el.textContent = suffix;
      el.style.fontFamily = this.term.options.fontFamily ?? "";
      el.style.fontSize = `${this.term.options.fontSize ?? 13}px`;
      el.style.lineHeight = "1";
    });
    this.marker = marker;
    this.deco = deco;
  }

  dispose(): void {
    this.complete = null;
    clearTimeout(this.noteTimer);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.clear();
    for (const s of this.subs) s.dispose();
  }
}
