/**
 * Transmissão de digitação: o que se digita (ou cola) numa das sessões marcadas vai também para as
 * outras marcadas. Só as sessões **marcadas** transmitem e recebem; as demais nunca são tocadas.
 * Módulo sem React: a tela assina as mudanças com `subscribe`.
 */
export type Receiver = (data: string) => boolean | void;

export class Broadcast {
  private members = new Set<string>();
  private receivers = new Map<string, Receiver>();
  private listeners = new Set<() => void>();
  private snapshot: readonly string[] = [];

  /** Ids dos painéis em transmissão (referência estável entre mudanças, para `useSyncExternalStore`). */
  getSnapshot = (): readonly string[] => this.snapshot;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  private changed() {
    this.snapshot = [...this.members];
    for (const l of this.listeners) l();
  }

  get active(): boolean {
    return this.members.size > 0;
  }

  has(id: string): boolean {
    return this.members.has(id);
  }

  /** Começa (ou redefine) a transmissão. Menos de duas sessões não é transmissão: encerra. */
  start(ids: readonly string[]): boolean {
    const unique = new Set(ids);
    this.members = unique.size >= 2 ? unique : new Set();
    this.changed();
    return this.active;
  }

  stop(): void {
    if (!this.active) return;
    this.members = new Set();
    this.changed();
  }

  /** A sessão fechou: sai da transmissão; se restar só uma, a transmissão acaba. Devolve true se acabou. */
  forget(id: string): boolean {
    this.receivers.delete(id);
    if (!this.members.delete(id)) return false;
    if (this.members.size < 2) this.members = new Set();
    this.changed();
    return !this.active;
  }

  /** Quem recebe a digitação transmitida (cada terminal registra o seu). */
  registerReceiver(id: string, fn: Receiver): () => void {
    this.receivers.set(id, fn);
    return () => {
      if (this.receivers.get(id) === fn) this.receivers.delete(id);
    };
  }

  /** `source` digitou `data`: entrega às outras sessões marcadas. Quem não é membro não transmite. */
  fanout(source: string, data: string): number {
    if (!this.members.has(source)) return 0;
    let delivered = 0;
    for (const id of this.members) {
      if (id === source) continue;
      if (this.receivers.get(id)?.(data) !== false && this.receivers.has(id)) delivered++;
    }
    return delivered;
  }
}

/** A transmissão do app (uma só). */
export const broadcast = new Broadcast();
