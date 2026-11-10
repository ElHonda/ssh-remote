export interface AutosaveOptions<T> {
  save: (value: T) => Promise<void>;
  delayMs?: number;
  serialize?: (value: T) => string;
  onError?: (error: unknown) => void;
  /** Estado já persistido (evita regravar o que acabou de ser lido). */
  initial?: T;
}

/**
 * Salva um estado com debounce, sem sobrepor gravações e sem regravar valores idênticos.
 * Só grava depois de `enable()`: antes disso (ex.: aguardando a decisão de restaurar), os
 * pedidos são descartados para não sobrescrever o estado salvo com um vazio.
 */
export class Autosave<T> {
  private ready = false;
  private disposed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<void> | null = null;
  private dirty = false;
  private snapshot: (() => T) | null = null;
  private last: string | null;
  private readonly delayMs: number;
  private readonly serialize: (value: T) => string;

  constructor(private readonly opts: AutosaveOptions<T>) {
    this.delayMs = opts.delayMs ?? 500;
    this.serialize = opts.serialize ?? ((v) => JSON.stringify(v));
    this.last = opts.initial === undefined ? null : this.serialize(opts.initial);
  }

  /** Libera a gravação. Com `saveNow`, grava o estado atual já (ex.: ao descartar o layout antigo). */
  enable(saveNow?: () => T): void {
    this.ready = true;
    if (saveNow) {
      this.snapshot = saveNow;
      void this.run();
    }
  }

  /** Declara que `value` já está persistido (ex.: acabou de ser lido do disco). */
  markSaved(value: T): void {
    this.last = this.serialize(value);
  }

  get enabled(): boolean {
    return this.ready;
  }

  request(snapshot: () => T): void {
    if (!this.ready || this.disposed) return;
    this.snapshot = snapshot;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, this.delayMs);
  }

  /** Grava já o que estiver pendente e espera terminar (usar ao fechar o app). */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
      await this.run();
    }
    while (this.inflight) await this.inflight;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private run(): Promise<void> {
    if (this.inflight) {
      this.dirty = true; // grava de novo, com o estado mais novo, quando a atual terminar
      return this.inflight;
    }
    if (!this.snapshot) return Promise.resolve();
    let value: T;
    let serialized: string;
    try {
      value = this.snapshot();
      serialized = this.serialize(value);
    } catch (e) {
      this.opts.onError?.(e);
      return Promise.resolve();
    }
    if (serialized === this.last) return Promise.resolve();
    this.inflight = this.opts
      .save(value)
      .then(() => { this.last = serialized; })
      .catch((e) => this.opts.onError?.(e)) // `last` não muda: a próxima mudança tenta de novo
      .finally(() => {
        this.inflight = null;
        if (this.dirty) {
          this.dirty = false;
          void this.run();
        }
      });
    return this.inflight;
  }
}
