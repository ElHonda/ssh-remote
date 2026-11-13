/**
 * Script de inicialização do terminal: linhas que o app **digita na sessão** (como se fossem suas) assim que
 * o terminal inicia, inclusive a cada reconexão. Só roda o que o próprio usuário escreveu na conexão ou na
 * pasta; importar um arquivo nunca traz script (o backend o descarta).
 */

export const MAX_SCRIPT_LINES = 100;
export const MAX_SCRIPT_CHARS = 8000;

/** As linhas que serão digitadas: sem linhas em branco nem espaços nas pontas (a ordem é mantida). */
export function scriptLines(text: string | null | undefined): string[] {
  return (text ?? "").split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim() !== "");
}

/** Motivo de o script não servir (null = serve). */
export function validateScript(text: string | null | undefined): string | null {
  const t = text ?? "";
  if (t.length > MAX_SCRIPT_CHARS) return `O script é grande demais (máximo ${MAX_SCRIPT_CHARS} caracteres).`;
  if (scriptLines(t).length > MAX_SCRIPT_LINES) return `O script tem linhas demais (máximo ${MAX_SCRIPT_LINES}).`;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(t)) return "O script tem caracteres de controle; use só texto.";
  return null;
}

export interface RunnerDeps {
  /** Digita texto na sessão (o mesmo que o usuário faria; não passa pelo assistente nem pela transmissão). */
  send(data: string): void;
  /** O cursor está num prompt de shell e a saída parou (a linha anterior terminou)? */
  ready(): boolean;
  /** Progresso: linha atual (1-based) e total; null = terminou ou foi cancelado. */
  onProgress(state: { step: number; total: number } | null): void;
  /** Espera entre verificações (injetável nos testes). */
  sleep?(ms: number): Promise<void>;
  /** Limite para o primeiro prompt e para cada linha terminar. */
  firstPromptMs?: number;
  perLineMs?: number;
}

export type RunResult = "done" | "cancelled" | "timeout";

/**
 * Digita as linhas uma a uma: espera o primeiro prompt, envia a linha com Enter e só segue quando o prompt
 * volta (o comando terminou). `cancel()` interrompe sem enviar mais nada.
 */
export class StartupRunner {
  private cancelled = false;

  constructor(private readonly deps: RunnerDeps) {}

  cancel(): void {
    this.cancelled = true;
  }

  private async until(cond: () => boolean, maxMs: number): Promise<boolean> {
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const step = 50;
    for (let waited = 0; waited <= maxMs; waited += step) {
      if (this.cancelled) return false;
      if (cond()) return true;
      await sleep(step);
    }
    return false;
  }

  async run(lines: string[]): Promise<RunResult> {
    const { send, ready, onProgress } = this.deps;
    if (lines.length === 0) return "done";
    const first = this.deps.firstPromptMs ?? 15_000;
    const per = this.deps.perLineMs ?? 60_000;
    try {
      onProgress({ step: 0, total: lines.length });
      if (!(await this.until(ready, first))) return this.cancelled ? "cancelled" : "timeout";
      for (let i = 0; i < lines.length; i++) {
        if (this.cancelled) return "cancelled";
        onProgress({ step: i + 1, total: lines.length });
        send(`${lines[i]}\r`);
        // Dá um instante para o eco começar (o prompt antigo ainda na tela não conta como "terminou").
        const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
        await sleep(120);
        if (!(await this.until(ready, per))) return this.cancelled ? "cancelled" : "timeout";
      }
      return "done";
    } finally {
      onProgress(null);
    }
  }
}
