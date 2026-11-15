/**
 * Acompanha a linha de comando que o usuário está digitando, a partir do que o terminal envia ao
 * servidor (`term.onData`). O app **não vê** o estado real do shell remoto (cursor, histórico dele,
 * Tab, edição por setas): por isso só considera a linha **confiável** enquanto ela é digitação
 * linear desde o prompt. Qualquer tecla que ele não saiba acompanhar torna a linha não confiável
 * até o próximo Enter ou Ctrl+C, e linha não confiável nunca é gravada nem recebe sugestão.
 */
export class LineTracker {
  /** O que foi digitado na linha atual (só vale se `trusted`). */
  text = "";
  /** A linha é digitação linear que o app consegue reproduzir? */
  trusted = true;
  /** A linha é a resposta a um pedido de senha (sem eco): nunca gravar nem sugerir. */
  secret = false;
  /** Em um programa que não é um shell (python, mysql, tela cheia…): nada é gravado. */
  foreign = false;
  /** Algo foi digitado nesta linha (mesmo que o app tenha perdido o controle dela). */
  dirty = false;
  /** O que tirou a linha do controle do app (para explicar ao usuário); vazio se nada. */
  lostBy = "";
  /**
   * O texto veio da **tela** (o app releu a linha depois de setas, Tab ou apagar tudo). Serve para sugerir,
   * mas a linha não é gravada no histórico: ela pode ter mudado entre a leitura e o Enter.
   */
  synced = false;
  /** Um Esc sozinho acabou de chegar: no readline, a próxima tecla logo depois vira Alt+tecla. */
  private escAt: number | null = null;

  /** A linha acabou de começar: nada foi digitado nem se perdeu o controle. */
  get fresh(): boolean {
    return this.text === "" && !this.dirty && this.lostBy === "" && this.trusted && !this.synced;
  }

  /**
   * O app releu a linha na tela e ela é só o prompt + `text` (cursor no fim): volta a acompanhá-la. Vale só
   * para sugerir (`synced`): essa linha não é gravada no histórico.
   */
  resync(text: string): void {
    if (this.secret || this.foreign) return;
    this.text = text;
    this.trusted = true;
    this.lostBy = "";
    this.synced = true;
    this.dirty = true;
  }

  /** A linha que vinha da releitura da tela deixou de poder ser lida: volta a ficar sem acompanhamento. */
  unsync(by: string): void {
    this.synced = false;
    this.markLost(by);
  }

  /** O que vale para gravar e sugerir agora. */
  get active(): boolean {
    return this.trusted && !this.secret && !this.foreign;
  }

  /** Um pedido de senha apareceu: a próxima linha é secreta (só se nada foi digitado ainda). */
  markSecretPrompt(): void {
    if (this.text === "") this.secret = true;
  }

  /** O prompt antes da digitação não parece o de um shell (ou estamos em tela cheia). */
  markForeign(foreign: boolean): void {
    if (this.text === "") this.foreign = foreign;
  }

  reset(): void {
    this.dirty = false;
    this.synced = false;
    this.escAt = null;
    this.lostBy = "";
    this.text = "";
    this.trusted = true;
    this.secret = false;
    this.foreign = false;
  }

  private markLost(by: string): void {
    if (this.trusted) this.lostBy = by;
    this.trusted = false;
  }

  /**
   * Processa um pedaço de entrada. Devolve as linhas **completadas** por Enter que podem ser
   * gravadas (confiáveis, sem segredo, não vazias e sem espaço no início, como o HISTCONTROL=ignorespace).
   */
  feed(data: string, now: number = Date.now()): string[] {
    const committed: string[] = [];
    const commit = () => {
      if (this.active && !this.synced && this.text.trim() !== "" && !this.text.startsWith(" ")) committed.push(this.text);
      this.reset();
    };
    let inPaste = false;
    for (let i = 0; i < data.length; i++) {
      const ch = data[i];
      const code = ch.charCodeAt(0);

      // Um Esc sozinho (sem nada depois no mesmo pedaço) não muda a linha. Mas, no readline, uma tecla
      // imprimível logo depois dele vira Alt+tecla (ex.: Esc, b = voltar uma palavra): aí a linha se perde.
      if (this.escAt !== null && ch !== "\x1b") {
        const recent = now - this.escAt < ESC_WINDOW_MS;
        this.escAt = null;
        if (recent && code >= 0x20 && code !== 0x7f && !inPaste) this.markLost(`Esc + ${ch}`);
      }

      if (ch === "\x1b") {
        // Sequências de escape: a colagem entre colchetes é entendida; o resto (setas, Home, Del, Alt+tecla…)
        // mexe no cursor ou no histórico do shell e deixa a linha não confiável.
        if (data.startsWith("\x1b[200~", i)) { inPaste = true; i += 5; continue; }
        if (data.startsWith("\x1b[201~", i)) { inPaste = false; i += 5; continue; }
        // Respostas do próprio terminal a perguntas do servidor (cor, posição do cursor, atributos…):
        // OSC (ESC ]), DCS (ESC P) e APC (ESC _) vão até BEL ou ST. Não são teclas do usuário.
        if (data[i + 1] === "]" || data[i + 1] === "P" || data[i + 1] === "_") {
          let k = i + 2;
          while (k < data.length && data[k] !== "\x07" && !(data[k] === "\x1b" && data[k + 1] === "\\")) k++;
          i = data[k] === "\x1b" ? k + 1 : k;
          continue;
        }
        let j = i + 1;
        if (data[j] === "[") {
          j++;
          while (j < data.length && !/[@-~]/.test(data[j])) j++;
        } else if (data[j] === "O") {
          j++;
        }
        const seq = data.slice(i, j + 1);
        i = j;
        if (seq === "\x1b[I" || seq === "\x1b[O") continue; // foco da janela: não é teclado
        if (isTerminalReply(seq)) continue; // resposta automática do terminal, não é tecla
        if (seq === "\x1b") { this.escAt = now; continue; } // Esc sozinho: não mexe na linha
        this.markLost(describeKey(seq));
        continue;
      }

      if (inPaste) {
        if (ch === "\r" || ch === "\n") {
          if (ch === "\n" && data[i - 1] === "\r") continue; // CRLF conta uma vez
          commit();
        } else if (code >= 0x20 && code !== 0x7f) {
          this.dirty = true;
          if (this.trusted) this.text += ch;
        }
        continue;
      }

      if (ch === "\r" || ch === "\n") {
        commit();
      } else if (code === 0x7f || code === 0x08) {
        if (this.trusted) this.text = [...this.text].slice(0, -1).join("");
      } else if (code === 0x03) {
        this.reset(); // Ctrl+C: nova linha
      } else if (code === 0x15) {
        if (this.trusted) this.text = ""; // Ctrl+U: apaga a linha (cursor no fim)
      } else if (code === 0x0b || code === 0x0c) {
        // Ctrl+K (cursor no fim: nada) e Ctrl+L (limpa a tela, a linha continua): sem efeito.
      } else if (code < 0x20) {
        this.markLost(code === 0x09 ? "Tab" : `Ctrl+${String.fromCharCode(code + 64)}`); // o shell muda a linha de um jeito que o app não acompanha
      } else {
        this.dirty = true;
        if (this.trusted) this.text += ch;
      }
    }
    return committed;
  }
}

/** Janela em que uma tecla depois de um Esc sozinho conta como Alt+tecla (o `keyseq-timeout` do readline é 500 ms). */
const ESC_WINDOW_MS = 500;

/** Respostas que o xterm envia sozinho (DA, DSR, posição do cursor, modo DEC…): nunca são teclas. */
export function isTerminalReply(seq: string): boolean {
  return /^\x1b\[[?>=]?[0-9;]*c$/.test(seq) // atributos do dispositivo (DA1/DA2)
    || /^\x1b\[[?]?[0-9;]*n$/.test(seq) // estado do dispositivo (DSR)
    || /^\x1b\[[0-9]+;[0-9]+R$/.test(seq) // posição do cursor (CPR)
    || /^\x1b\[[?]?[0-9;]*\$y$/.test(seq) // modo DEC (DECRPM)
    || /^\x1b\[[0-9;]*t$/.test(seq); // tamanho da janela
}

/** Nome legível da tecla de uma sequência de escape (só para explicar ao usuário). */
export function describeKey(seq: string): string {
  const m = /^\x1b(?:\[|O)(?:1;[0-9])?([A-D])$/.exec(seq);
  if (m) return ({ A: "↑", B: "↓", C: "→", D: "←" } as Record<string, string>)[m[1]];
  if (/^\x1b\[[0-9]*~$/.test(seq)) return "Home/End/Del/PgUp/PgDn";
  if (/^\x1b\[[HF]$/.test(seq) || /^\x1bO[HF]$/.test(seq)) return "Home/End";
  return seq.replace(/\x1b/g, "Esc ").replace(/[\x00-\x1f]/g, "?");
}
