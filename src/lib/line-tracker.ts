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
    this.text = "";
    this.trusted = true;
    this.secret = false;
    this.foreign = false;
  }

  /**
   * Processa um pedaço de entrada. Devolve as linhas **completadas** por Enter que podem ser
   * gravadas (confiáveis, sem segredo, não vazias e sem espaço no início, como o HISTCONTROL=ignorespace).
   */
  feed(data: string): string[] {
    const committed: string[] = [];
    const commit = () => {
      if (this.active && this.text.trim() !== "" && !this.text.startsWith(" ")) committed.push(this.text);
      this.reset();
    };
    let inPaste = false;
    for (let i = 0; i < data.length; i++) {
      const ch = data[i];
      const code = ch.charCodeAt(0);

      if (ch === "\x1b") {
        // Sequências de escape: a colagem entre colchetes é entendida; o resto (setas, Home, Del, Alt+tecla…)
        // mexe no cursor ou no histórico do shell e deixa a linha não confiável.
        if (data.startsWith("\x1b[200~", i)) { inPaste = true; i += 5; continue; }
        if (data.startsWith("\x1b[201~", i)) { inPaste = false; i += 5; continue; }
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
        this.trusted = false;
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
        this.trusted = false; // Tab, Ctrl+A/E/R/W/D/T/Y…: o shell muda a linha de um jeito que o app não acompanha
      } else {
        this.dirty = true;
        if (this.trusted) this.text += ch;
      }
    }
    return committed;
  }
}
