import type { IDecoration, IDisposable, IMarker, Terminal } from "@xterm/xterm";
import type { CommandAssistMode } from "../types";
import { CommandHistory, type CommandSort, type GroupedCommand } from "./command-history";
import { looksFailed } from "./command-result";
import { decideComplete, decideKey, ghostSuffix, isCtrlSpace } from "./assist";
import { LineTracker } from "./line-tracker";
import { endsWithSecretPrompt, looksLikeShellPrompt } from "./secrets";

/** A lista do autocompletar (Ctrl+Espaço) que a tela mostra. */
export interface AssistView {
  /** Comandos candidatos, na ordem escolhida. */
  matches: readonly string[];
  /** O escolhido. */
  index: number;
  /** Onde pôr a lista: junto à linha do cursor (px a partir do topo do terminal), abaixo ou acima dela. */
  anchor?: { y: number; above: boolean };
  /** De onde vem cada item (conexões e total de usos), na mesma ordem de `matches`. */
  details?: readonly string[];
  /** Como a lista está ordenada. */
  sort?: CommandSort;
}

export interface AssistOptions {
  mode: () => CommandAssistMode;
  /** Escopo onde se grava: o id da conexão. */
  scope: () => string;
  /** O texto cinza sugere a partir de todas as conexões (não só desta)? */
  global: () => boolean;
  /** Ordem das sugestões: mais recentes ou mais usados. */
  sort: () => CommandSort;
  /** O usuário alternou a ordem na lista (Ctrl+Espaço de novo): guardar a escolha. */
  onSortChange: (sort: CommandSort) => void;
  /** Nome da conexão de um escopo do histórico (para mostrar de onde vem cada comando). */
  scopeLabel: (scope: string) => string;
  /** Envia teclas à sessão (e à transmissão): o mesmo caminho da digitação. */
  send: (data: string) => void;
  history: CommandHistory;
  /** A lista do autocompletar mudou (null = fechada). */
  onView: (view: AssistView | null) => void;
  /** Uma dica explicando por que o assistente não agiu (null = some). */
  onNote: (note: string | null) => void;
}

/** Quantas linhas de saída lemos do fim para reconhecer um pedido de senha. */
const TAIL_CHARS = 240;
/** Quanto da saída de um comando guardar para procurar erro, e quanto silêncio indica que ele terminou. */
const PENDING_OUT_CHARS = 4000;
const PENDING_IDLE_MS = 1200;

/**
 * Lê a linha de comando que está na tela: do começo da linha (incluindo as linhas quebradas acima) até o
 * cursor. Devolve null se o cursor não está no fim do que foi escrito (há texto depois dele), porque aí o
 * que está à esquerda não é a linha toda.
 */
export function readScreenLine(term: Terminal): string | null {
  const b = term.buffer.active;
  const row = b.baseY + b.cursorY;
  let first = row;
  while (first > 0 && b.getLine(first)?.isWrapped) first--;
  let before = "";
  for (let r = first; r < row; r++) before += b.getLine(r)?.translateToString(false) ?? "";
  const cur = b.getLine(row);
  if (!cur) return null;
  const upToCursor = cur.translateToString(false, 0, b.cursorX);
  const rest = cur.translateToString(true, b.cursorX).trim();
  // Texto depois do cursor (cursor no meio, ou prompt à direita como o RPROMPT do zsh): não dá para saber.
  let below = "";
  for (let r = row + 1; r <= row + 3 && b.getLine(r)?.isWrapped; r++) below += b.getLine(r)?.translateToString(true) ?? "";
  if (rest !== "" || below.trim() !== "") return null;
  return before + upToCursor; // sem aparar o fim: um espaço digitado faz parte da linha
}

/**
 * Assistente de comandos de um terminal: acompanha a linha digitada, lembra os comandos, mostra a
 * sugestão em texto cinza depois do cursor (→ completa) e abre o autocompletar com Ctrl+Espaço. As setas
 * ↑ e ↓ **nunca** são interceptadas: são do terminal. Tudo no cliente: **só envia as teclas que faltam**
 * (o que o usuário digitaria) e nunca escreve nada além disso no servidor.
 */
export class TerminalAssist implements IDisposable {
  readonly tracker = new LineTracker();
  /** Autocompletar (Ctrl+Espaço) aberto: candidatos agrupados por comando, de todas as conexões. */
  private complete: { items: GroupedCommand[]; index: number } | null = null;
  /** Ordem escolhida na própria lista, valendo até a preferência salva alcançar. */
  private sortLocal: CommandSort | null = null;
  private matches: string[] = [];
  private tail = "";
  private deco: IDecoration | undefined;
  private marker: IMarker | undefined;
  private raf = 0;
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  /** O que havia antes do cursor quando a linha começou (o prompt): serve para reler a linha pela tela. */
  private promptSeen = "";
  /** Comandos enviados cuja saída ainda está chegando: só são lembrados se não mostrarem um erro. */
  private pending: { cmd: string; out: string; scope: string }[] = [];
  private pendingTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly subs: IDisposable[] = [];
  private readonly decoder = new TextDecoder();

  constructor(private readonly term: Terminal, private readonly opts: AssistOptions) {
    // A sugestão acompanha o cursor depois que o eco do servidor chega.
    this.subs.push(this.term.onWriteParsed(() => this.schedule()), this.term.onCursorMove(() => this.schedule()));
    // O histórico muda também por fora (outro terminal terminou um comando, tela de gestão): a sugestão acompanha.
    this.subs.push({ dispose: this.opts.history.onChange(() => { this.recompute(); this.schedule(); }) });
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
   * O app perdeu o controle da linha (setas, Tab, apagar tudo…): relê a linha na tela e, se ela é o prompt
   * conhecido + um texto (com o cursor no fim), volta a acompanhá-la. Assim o assistente se recupera sozinho.
   */
  private trySync(): void {
    const t = this.tracker;
    if (t.secret || t.foreign || this.promptSeen === "") return;
    // Linha acompanhada pelo que foi digitado (`trusted`, não `synced`): nada a reler. Linha vinda da tela
    // (`synced`) é relida a cada quadro: o eco do servidor chega depois da tecla (Tab, por exemplo).
    if (t.trusted && !t.synced) return;
    const line = readScreenLine(this.term);
    if (line === null || !line.startsWith(this.promptSeen)) {
      if (t.synced) t.unsync("tela"); // a linha na tela deixou de ser «prompt + texto»
      return;
    }
    // O prompt foi guardado sem os espaços do fim (o xterm os apara): o que sobra começa pelo espaço que o separa do texto.
    const text = line.slice(this.promptSeen.length).replace(/^ +/, "");
    // eslint-disable-next-line no-control-regex
    if (/[\x00-\x1f\x7f]/.test(text)) return; // não é uma linha simples que o app entenda
    t.resync(text);
  }

  /**
   * O usuário digitou (ou colou) `data`. Também é chamado com o que o próprio assistente enviou, para a
   * linha acompanhada continuar igual à do servidor.
   */
  onInput(data: string, fromAssist = false): void {
    if (!this.enabled) { this.tracker.reset(); this.clear(); return; }
    if (this.alternate) { this.tracker.reset(); this.clear(); return; } // vim, less, htop…: não é um shell
    if (!fromAssist) {
      // A dica some quando você digita de verdade; teclas de controle e setas não a apagam.
      // eslint-disable-next-line no-control-regex
      if (/[^\x00-\x1f\x7f]/.test(data.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b./g, ""))) this.note(null);
    }
    // Começo de uma linha: guarda o prompt (para reler a linha pela tela depois) e confere se parece o de um shell.
    if (this.tracker.fresh && !/^[\r\n]*$/.test(data) && !/^\x1b\[[IO]$/.test(data)) {
      this.promptSeen = this.promptText();
      // eslint-disable-next-line no-control-regex
      if (/[^\r\n\x00-\x1f\x7f]/.test(data)) this.tracker.markForeign(!looksLikeShellPrompt(this.promptSeen));
    }
    // O comando anterior termina (o usuário já está digitando outra coisa): decide se vale lembrá-lo.
    if (/[^\x00-\x1f\x7f]/.test(data)) this.settlePending();
    for (const cmd of this.tracker.feed(data)) {
      this.settlePending();
      this.pending.push({ cmd, out: "", scope: this.opts.scope() });
      this.armPendingTimer();
    }
    if (this.complete && !fromAssist) {
      // Digitar (ou Backspace) refina a lista; Enter, setas e outras sequências de controle a fecham.
      // eslint-disable-next-line no-control-regex
      if (/[\x00-\x1f]/.test(data)) this.closeComplete(); else this.refreshComplete();
    }
    this.recompute();
    this.schedule();
  }

  private armPendingTimer() {
    clearTimeout(this.pendingTimer);
    this.pendingTimer = setTimeout(() => this.settlePending(), PENDING_IDLE_MS);
  }

  /** Lembra os comandos pendentes que não mostraram erro na saída; descarta os que falharam. */
  private settlePending() {
    clearTimeout(this.pendingTimer);
    const list = this.pending;
    this.pending = [];
    for (const p of list) if (!looksFailed(p.out)) this.opts.history.add(p.scope, p.cmd);
  }

  /** Saída do servidor: reconhece um pedido de senha (o que se digita depois não tem eco). */
  onOutput(data: string | Uint8Array): void {
    const text = typeof data === "string" ? data : this.decoder.decode(data);
    this.tail = (this.tail + text).slice(-TAIL_CHARS);
    const cur = this.pending[this.pending.length - 1];
    if (cur) {
      cur.out = (cur.out + text).slice(-PENDING_OUT_CHARS);
      this.armPendingTimer();
    }
    if (this.enabled && endsWithSecretPrompt(this.tail)) this.tracker.markSecretPrompt();
    this.schedule();
  }

  /** Para `attachCustomKeyEventHandler`: devolve false quando o assistente tratou a tecla. */
  onKey(e: KeyboardEvent): boolean {
    if (e.type !== "keydown" || !this.enabled || this.alternate) return true;
    if (isCtrlSpace(e)) { e.preventDefault(); this.onCtrlSpace(); this.schedule(); return false; }
    if (this.complete) {
      const c = decideComplete(e, { items: this.complete.items.map((i) => i.c), index: this.complete.index, text: this.tracker.text });
      if (c.remove) { this.removeChosen(); return false; }
      if (c.close) this.closeComplete(); else this.complete.index = c.index;
      this.emitView();
      this.schedule();
      if (!c.consume) return true;
      e.preventDefault();
      if (c.send) this.opts.send(c.send);
      return false;
    }
    const d = decideKey(e, { enabled: true, active: this.tracker.active, text: this.tracker.text, matches: this.matches });
    if (!d.consume) return true;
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
    if (!this.complete) return null;
    return {
      matches: this.complete.items.map((i) => i.c), index: this.complete.index, anchor: this.anchor(), sort: this.sort(),
      details: this.complete.items.map((i) => this.detail(i)),
    };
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

  /** Del na lista: esquece o comando escolhido em todas as conexões (sem confirmar: é só uma sugestão). */
  private removeChosen() {
    const c = this.complete;
    const item = c?.items[c.index];
    if (!c || !item) return;
    this.opts.history.removeMany(item.scopes.map((scope) => ({ scope, c: item.c })));
    const keep = c.index;
    this.refreshComplete();
    if (this.complete) this.complete.index = Math.min(keep, this.complete.items.length - 1);
    this.emitView();
    this.note(`Removido: ${this.clip(item.c)}`);
    this.schedule();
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
    // Linha nova ainda sem nada digitado: o que está antes do cursor é o prompt.
    if (this.tracker.fresh) {
      this.promptSeen = this.promptText();
      this.tracker.markForeign(!looksLikeShellPrompt(this.promptSeen));
    }
    this.trySync(); // se a linha foi editada (setas, Tab, apagar tudo), relê pela tela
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
    if (!t.trusted) return `Assistente pausado nesta linha: o app não conseguiu reler a linha${t.lostBy ? ` depois de «${t.lostBy}»` : ""}. Apague a linha ou aperte Enter para voltar.`;
    return null;
  }

  private note(text: string | null) {
    clearTimeout(this.noteTimer);
    this.opts.onNote(text);
    if (text) this.noteTimer = setTimeout(() => this.opts.onNote(null), 7000);
  }

  /** O texto cinza: o primeiro candidato do histórico, só com algo já digitado. */
  private recompute() {
    const text = this.tracker.text;
    this.matches = !this.tracker.active || text === "" ? []
      : this.opts.global() ? this.opts.history.matchesAll(text, 20, false, this.sort())
      : this.opts.history.matches(this.opts.scope(), text, 20, false, this.sort());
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

  /** Desenha o texto cinza depois do cursor, na célula certa (o xterm cuida da posição). */
  private render() {
    this.clear();
    if (!this.enabled || this.alternate) return;
    this.trySync(); // depois de setas, Tab ou apagar tudo, a linha volta a ser acompanhada pela tela
    this.recompute();
    if (this.complete) this.emitView();
    let suffix = ghostSuffix({ enabled: true, active: this.tracker.active, text: this.tracker.text, matches: this.matches });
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
    this.settlePending();
    this.complete = null;
    clearTimeout(this.noteTimer);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.clear();
    for (const s of this.subs) s.dispose();
  }
}
