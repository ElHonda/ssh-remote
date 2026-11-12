import type { IDecoration, IDisposable, IMarker, Terminal } from "@xterm/xterm";
import type { CommandAssistMode } from "../types";
import { CommandHistory } from "./command-history";
import { decideKey, ghostSuffix } from "./assist";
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
}

export interface AssistOptions {
  mode: () => CommandAssistMode;
  /** Escopo onde se grava: o id da conexão. */
  scope: () => string;
  /** Sugerir a partir de todas as conexões (não só desta)? */
  global: () => boolean;
  /** Prévia: ↑ abre a lista de comandos lembrados (digitado ou linha vazia); desligado, o ↑ vai ao shell. */
  upList: () => boolean;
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
    return this.cycling ? { matches: this.matches, index: this.index, anchor: this.anchor() } : null;
  }

  /** Mostra por que o ↑ foi para o shell, com o que o app enxergou. */
  private explainPassThrough() {
    const t = this.tracker;
    const clip = (s: string, n = 40) => (s.length > n ? `…${s.slice(-n)}` : s);
    let why: string | null = null;
    if (t.secret) why = "Assistente pausado: esta linha é a resposta a um pedido de senha.";
    else if (t.foreign) why = `Assistente pausado nesta linha: o prompt «${clip(this.promptSeen.trim())}» não parece o de um shell.`;
    else if (!t.trusted) why = `Assistente pausado nesta linha: o app perdeu o controle da linha${t.lostBy ? ` por «${t.lostBy}»` : ""} (setas, Tab e atalhos de edição mudam a linha no servidor sem o app ver). Apague a linha (Ctrl+C) para voltar.`;
    else if (this.matches.length === 0) why = `Nenhum comando lembrado começa com «${clip(t.text)}». O assistente só conhece o que você digitou neste aplicativo; o histórico do servidor não é lido.`;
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
      : this.opts.global() ? this.opts.history.matchesAll(this.tracker.text, 20, allow)
      : this.opts.history.matches(this.opts.scope(), this.tracker.text, 20, allow);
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
    clearTimeout(this.noteTimer);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.clear();
    for (const s of this.subs) s.dispose();
  }
}
