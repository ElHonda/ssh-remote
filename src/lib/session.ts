import type { CmdError, Forward, ForwardStatus, PromptRequest } from "../types";

/** Por que a sessão terminou (espelha `CloseInfo` do backend). */
export type CloseInfo =
  | { kind: "exited"; code: number }
  | { kind: "dropped"; message: string }
  | { kind: "local" };

export type SessionState =
  | { phase: "connecting"; attempt: number }
  | { phase: "connected" }
  /** O shell terminou (ex.: `exit`). Não reconecta sozinho. */
  | { phase: "ended"; code: number }
  /** Conexão perdida. Com `retryAt`, uma nova tentativa automática está agendada. */
  | { phase: "dropped"; message: string; retryAt?: number; attempt: number }
  /** Não foi possível conectar. `retriable` = reconexão manual pode funcionar sem mudar nada. */
  | { phase: "failed"; message: string; retriable: boolean };

export interface SessionApi {
  open(
    connId: string, sessionId: string, cols: number, rows: number, passphrase: string | undefined,
    onOutput: (data: Uint8Array) => void, onClose: (info: CloseInfo) => void,
    askPrompt: (request: PromptRequest) => Promise<string[] | null>,
    onForwards?: (status: ForwardStatus[]) => void,
  ): Promise<string | null | void>;
  write(sessionId: string, data: Uint8Array): void;
  resize(sessionId: string, cols: number, rows: number): void;
  close(sessionId: string): void | Promise<void>;
  /** Fecha / reabre um túnel da sessão; a lista nova volta por `onForwards`. */
  tunnelOpen?(sessionId: string, forward: Forward): void | Promise<void>;
  tunnelClose?(sessionId: string, index: number): void | Promise<void>;
  tunnelReopen?(sessionId: string, index: number): void | Promise<void>;
  trustHost(host: string, port: number, fingerprint: string): Promise<void>;
}

export interface SessionUi {
  /** Bytes crus da sessão (o terminal decodifica, inclusive UTF-8 partido entre pedaços) ou avisos em texto. */
  write(data: string | Uint8Array): void;
  size(): { cols: number; rows: number };
  confirmTrust(host: string, port: number, fingerprint: string): Promise<boolean>;
  askPassphrase(path: string): Promise<string | null>;
  /** Pergunta do servidor na autenticação interativa (senha, código do 2FA…). `null` = cancelou. */
  askPrompt(request: PromptRequest): Promise<string[] | null>;
  onState(state: SessionState): void;
  /** O arquivo de log da sessão (null = sem log ou a sessão acabou). */
  onLog?(path: string | null): void;
  /** O terminal (re)iniciou: a sessão acabou de conectar (inclusive depois de uma reconexão). */
  onReady?(): void;
  /** Resultado de abrir os túneis da conexão (vazio = sem túneis ou a sessão acabou). */
  onForwards?(status: ForwardStatus[]): void;
}

export interface SessionOptions {
  connId: string;
  /** Lido a cada queda, para refletir edições da conexão sem recriar o controlador. */
  autoReconnect: () => boolean;
  newId?: () => string;
}

/** Espera antes da n-ésima tentativa automática (0-based). Depois da última entrada, repete a última. */
export const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const;
export const MAX_AUTO_ATTEMPTS = BACKOFF_MS.length;
/** Uma sessão que durou isto ou mais conta como "estável": zera o contador de tentativas. */
export const STABLE_AFTER_MS = 30_000;

export const backoffMs = (attempt: number): number =>
  BACKOFF_MS[Math.min(Math.max(attempt, 0), BACKOFF_MS.length - 1)];

export const toCmdError = (e: unknown): CmdError =>
  typeof e === "object" && e !== null && "kind" in e ? (e as CmdError) : { kind: "message", message: String(e) };

const MAX_PROMPT_ROUNDS = 3;
const ENTER = new Set(["\r", "\n", "\r\n"]);

const red = (s: string) => `\r\n\x1b[31m${s}\x1b[0m\r\n`;
const yellow = (s: string) => `\r\n\x1b[33m${s}\x1b[0m\r\n`;
const green = (s: string) => `\r\n\x1b[32m${s}\x1b[0m\r\n`;

/**
 * Ciclo de vida de uma sessão de terminal: conectar, detectar fim/queda, reconectar (manual ou
 * automático com recuo) e descartar sem deixar sessões órfãs. Sem dependência de React/xterm.
 *
 * Invariantes:
 *  - Callbacks de uma sessão antiga (outra "geração") são ignorados.
 *  - Uma conexão que termina de abrir depois de `dispose()` ou de uma reconexão é fechada.
 *  - Só quedas de rede e falhas transitórias de conexão são repetidas sozinhas; falha de
 *    autenticação, chave de host alterada, cofre bloqueado e fim normal do shell nunca.
 */
export class SessionController {
  private gen = 0;
  private current: string | null = null;
  /** A sessão `current` já terminou de abrir no backend (só então há o que fechar). */
  private currentOpen = false;
  private disposed = false;
  private attempt = 0;
  private connectedAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private passphrase: string | undefined;
  private retrying = false;
  private state: SessionState = { phase: "connecting", attempt: 0 };

  constructor(
    private readonly api: SessionApi,
    private readonly ui: SessionUi,
    private readonly opts: SessionOptions,
  ) {}

  get phase(): SessionState["phase"] {
    return this.state.phase;
  }

  start(): void {
    void this.connect();
  }

  /** Reconexão pedida pelo usuário: recomeça a contagem de tentativas e substitui a sessão atual. */
  reconnect(): void {
    if (this.disposed || this.state.phase === "connecting") return;
    this.clearTimer();
    this.supersede();
    this.attempt = 0;
    this.retrying = true;
    void this.connect();
  }

  /** Cancela uma tentativa automática agendada e fica em espera manual. */
  cancelRetry(): void {
    if (this.state.phase !== "dropped" || this.state.retryAt === undefined) return;
    this.clearTimer();
    this.set({ phase: "dropped", message: this.state.message, attempt: this.state.attempt });
  }

  input(data: string): void {
    if (this.disposed) return;
    switch (this.state.phase) {
      case "connected":
        if (this.current) this.api.write(this.current, new TextEncoder().encode(data));
        break;
      case "ended":
      case "dropped":
        if (ENTER.has(data)) this.reconnect();
        break;
      case "failed":
        if (this.state.retriable && ENTER.has(data)) this.reconnect();
        break;
    }
  }

  /**
   * Entrada vinda de outra sessão (transmissão de digitação). Só escreve numa sessão **conectada**:
   * nunca reconecta, e o Enter transmitido não faz uma sessão caída tentar de novo sozinha.
   */
  inputFromBroadcast(data: string): boolean {
    if (this.disposed || this.state.phase !== "connected" || !this.current) return false;
    this.api.write(this.current, new TextEncoder().encode(data));
    return true;
  }

  /** Abre um túnel avulso (vale só para esta sessão) na sessão conectada. */
  openTunnel(forward: Forward): void {
    if (this.disposed || this.state.phase !== "connected" || !this.current) return;
    void this.api.tunnelOpen?.(this.current, forward);
  }

  /** Fecha (`close`) ou reabre (`reopen`) o túnel de índice `index` da sessão conectada. */
  tunnel(action: "close" | "reopen", index: number): void {
    if (this.disposed || this.state.phase !== "connected" || !this.current) return;
    void (action === "close" ? this.api.tunnelClose : this.api.tunnelReopen)?.call(this.api, this.current, index);
  }

  resize(cols: number, rows: number): void {
    if (!this.disposed && this.state.phase === "connected" && this.current) {
      this.api.resize(this.current, cols, rows);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTimer();
    this.supersede();
  }

  // ---- internos ----

  private isCurrent(gen: number): boolean {
    return !this.disposed && gen === this.gen;
  }

  private set(state: SessionState): void {
    this.state = state;
    if (!this.disposed) {
      if (state.phase !== "connected") { this.ui.onLog?.(null); this.ui.onForwards?.([]); }
      this.ui.onState(state);
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Invalida a geração atual e fecha a sessão que ela tinha (se houver). */
  private supersede(): void {
    this.gen++;
    const old = this.current;
    const wasOpen = this.currentOpen;
    this.current = null;
    this.currentOpen = false;
    // Ainda conectando: não há nada para fechar agora; `connect()` fecha quando a abertura terminar.
    if (old && wasOpen) void this.api.close(old);
  }

  private async connect(): Promise<void> {
    if (this.disposed) return;
    this.clearTimer();
    const gen = ++this.gen;
    const sessionId = this.opts.newId?.() ?? crypto.randomUUID();
    this.current = sessionId;
    this.currentOpen = false;
    this.set({ phase: "connecting", attempt: this.attempt });

    let rounds = 0;
    for (;;) {
      let earlyClose: CloseInfo | undefined;
      let opened = false;
      const { cols, rows } = this.ui.size();
      try {
        const logPath = await this.api.open(
          this.opts.connId, sessionId, cols, rows, this.passphrase,
          (bytes) => { if (this.isCurrent(gen)) this.ui.write(bytes); },
          (info) => {
            if (!this.isCurrent(gen)) return;
            if (opened) this.handleClose(gen, info);
            else earlyClose = info; // o fim chegou antes da resposta do `open`
          },
          (request) => this.ui.askPrompt(request),
          (status) => { if (this.isCurrent(gen)) this.ui.onForwards?.(status); },
        );
        opened = true;
        if (!this.isCurrent(gen)) {
          // Descartada ou substituída enquanto conectava: a sessão recém-aberta ficaria órfã.
          void this.api.close(sessionId);
          return;
        }
        this.currentOpen = true;
        this.connectedAt = Date.now();
        if (this.retrying) this.ui.write(green("[reconectado]"));
        this.retrying = false;
        this.set({ phase: "connected" });
        this.ui.onLog?.(typeof logPath === "string" ? logPath : null);
        if (!earlyClose) this.ui.onReady?.();
        if (earlyClose) this.handleClose(gen, earlyClose);
        return;
      } catch (raw) {
        if (!this.isCurrent(gen)) return;
        const e = toCmdError(raw);
        if (e.kind === "host_key_unknown" && rounds++ < MAX_PROMPT_ROUNDS) {
          const ok = await this.ui.confirmTrust(e.host, e.port, e.fingerprint);
          if (!this.isCurrent(gen)) return;
          if (!ok) return this.fail("host não confiado", true);
          await this.api.trustHost(e.host, e.port, e.fingerprint);
          if (!this.isCurrent(gen)) return;
          continue;
        }
        if (e.kind === "passphrase_required" && rounds++ < MAX_PROMPT_ROUNDS) {
          const p = await this.ui.askPassphrase(e.path);
          if (!this.isCurrent(gen)) return;
          if (p === null) return this.fail("passphrase não informada", true);
          this.passphrase = p;
          continue;
        }
        return this.handleOpenError(gen, e);
      }
    }
  }

  private handleOpenError(gen: number, e: CmdError): void {
    switch (e.kind) {
      case "host_key_changed":
        return this.fail(`ALERTA: a chave de ${e.host}:${e.port} mudou (esperado ${e.expected}, recebido ${e.got}). Conexão abortada.`, false);
      case "host_key_unknown":
        return this.fail("host desconhecido", true);
      case "passphrase_required":
        return this.fail("a chave exige passphrase", true);
      case "vault_locked":
        return this.fail("cofre bloqueado: desbloqueie-o e reconecte", true);
      case "auth_failed":
        return this.fail("autenticação recusada", true);
      case "auth_cancelled":
        // Quem cancelou a pergunta do servidor não quer ser perguntado de novo sozinho: sem reconexão automática.
        return this.fail("autenticação cancelada", true);
      case "message":
        // Falha transitória (rede, recusada, timeout): vale tentar de novo se o usuário pediu.
        return this.retryOrFail(gen, e.message);
    }
  }

  private fail(message: string, retriable: boolean): void {
    this.current = null;
    this.ui.write(red(`[erro] ${message}`));
    this.set({ phase: "failed", message, retriable });
  }

  private handleClose(gen: number, info: CloseInfo): void {
    if (!this.isCurrent(gen)) return;
    this.current = null;
    switch (info.kind) {
      case "local":
        return; // fomos nós; quem pediu já cuidou do estado
      case "exited":
        this.ui.write(yellow(`[sessão encerrada (código ${info.code})] Enter para reconectar`));
        return this.set({ phase: "ended", code: info.code });
      case "dropped":
        if (Date.now() - this.connectedAt >= STABLE_AFTER_MS) this.attempt = 0;
        this.ui.write(red(`[conexão perdida: ${info.message}]`));
        return this.retryOrFail(gen, info.message);
    }
  }

  private retryOrFail(gen: number, message: string): void {
    if (!this.opts.autoReconnect() || this.attempt >= MAX_AUTO_ATTEMPTS) {
      this.current = null;
      if (this.state.phase === "connecting") this.ui.write(red(`[erro] ${message}`));
      return this.set({ phase: "dropped", message, attempt: this.attempt });
    }
    const delay = backoffMs(this.attempt);
    const attempt = ++this.attempt;
    this.current = null;
    this.set({ phase: "dropped", message, retryAt: Date.now() + delay, attempt });
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.isCurrent(gen)) {
        this.retrying = true;
        this.ui.write(yellow(`[reconectando (tentativa ${attempt}/${MAX_AUTO_ATTEMPTS})…]`));
        void this.connect();
      }
    }, delay);
  }
}

