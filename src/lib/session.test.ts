import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BACKOFF_MS, MAX_AUTO_ATTEMPTS, STABLE_AFTER_MS, SessionController, backoffMs,
  type CloseInfo, type SessionApi, type SessionState, type SessionUi,
} from "./session";
import type { CmdError, ForwardStatus, PromptRequest } from "../types";

interface PendingOpen {
  sessionId: string;
  passphrase: string | undefined;
  onOutput: (b: Uint8Array) => void;
  onClose: (i: CloseInfo) => void;
  askPrompt: (r: PromptRequest) => Promise<string[] | null>;
  resolve: () => void;
  reject: (e: unknown) => void;
  settled: boolean;
}

class FakeApi implements SessionApi {
  opens: PendingOpen[] = [];
  closed: string[] = [];
  writes: { id: string; text: string }[] = [];
  resizes: { id: string; cols: number; rows: number }[] = [];
  trusted: { host: string; port: number; fp: string }[] = [];
  live = new Set<string>();
  autoResolve = false;
  logPath: string | null = null;
  forwardsCb: ((s: ForwardStatus[]) => void) | undefined;

  open(_c: string, sessionId: string, _cols: number, _rows: number, passphrase: string | undefined,
    onOutput: (b: Uint8Array) => void, onClose: (i: CloseInfo) => void,
    askPrompt: (r: PromptRequest) => Promise<string[] | null>,
    onForwards?: (s: ForwardStatus[]) => void): Promise<string | null | void> {
    this.forwardsCb = onForwards;
    return new Promise<string | null | void>((resolve, reject) => {
      const p: PendingOpen = {
        sessionId, passphrase, onOutput, onClose, askPrompt, settled: false,
        resolve: () => { if (p.settled) return; p.settled = true; this.live.add(sessionId); resolve(this.logPath); },
        reject: (e) => { if (p.settled) return; p.settled = true; reject(e); },
      };
      this.opens.push(p);
      if (this.autoResolve) p.resolve();
    });
  }
  write(id: string, data: Uint8Array) { this.writes.push({ id, text: new TextDecoder().decode(data) }); }
  resize(id: string, cols: number, rows: number) { this.resizes.push({ id, cols, rows }); }
  close(id: string) { this.closed.push(id); this.live.delete(id); }
  tunnelCalls: { action: string; id: string; index: number }[] = [];
  opened: { id: string; forward: unknown }[] = [];
  tunnelOpen(id: string, forward: unknown) { this.opened.push({ id, forward }); }
  tunnelClose(id: string, index: number) { this.tunnelCalls.push({ action: "close", id, index }); }
  tunnelReopen(id: string, index: number) { this.tunnelCalls.push({ action: "reopen", id, index }); }
  async trustHost(host: string, port: number, fp: string) { this.trusted.push({ host, port, fp }); }

  get last(): PendingOpen { return this.opens[this.opens.length - 1]; }
  /** Fim da sessão iniciado pelo servidor. */
  remoteClose(p: PendingOpen, info: CloseInfo) { this.live.delete(p.sessionId); p.onClose(info); }
}

class FakeUi implements SessionUi {
  written: (string | Uint8Array)[] = [];
  states: SessionState[] = [];
  trustAnswers: boolean[] = [];
  passphraseAnswers: (string | null)[] = [];
  trustAsked: { host: string; port: number; fp: string }[] = [];
  passphraseAsked = 0;
  prompts: PromptRequest[] = [];
  promptAnswers: (string[] | null)[] = [];
  write(d: string | Uint8Array) { this.written.push(d); }
  size() { return { cols: 80, rows: 24 }; }
  async confirmTrust(host: string, port: number, fp: string) { this.trustAsked.push({ host, port, fp }); return this.trustAnswers.shift() ?? true; }
  async askPrompt(r: PromptRequest) { this.prompts.push(r); return this.promptAnswers.shift() ?? null; }
  async askPassphrase() { this.passphraseAsked++; return this.passphraseAnswers.shift() ?? null; }
  forwards: unknown[][] = [];
  onForwards(f: unknown[]) { this.forwards.push(f); }
  logs: (string | null)[] = [];
  onLog(p: string | null) { this.logs.push(p); }
  onState(s: SessionState) { this.states.push(s); }
  get state(): SessionState { return this.states[this.states.length - 1]; }
  get text(): string { return this.written.map((w) => (typeof w === "string" ? w : new TextDecoder().decode(w))).join(""); }
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const msg = (message: string): CmdError => ({ kind: "message", message });

function make(opts: { auto?: boolean | (() => boolean) } = {}) {
  const api = new FakeApi();
  const ui = new FakeUi();
  let n = 0;
  const auto = opts.auto ?? false;
  const c = new SessionController(api, ui, {
    connId: "c1", autoReconnect: typeof auto === "function" ? auto : () => auto, newId: () => `s${++n}`,
  });
  return { api, ui, c };
}

async function connected(opts: Parameters<typeof make>[0] = {}) {
  const m = make(opts);
  m.c.start();
  await settle();
  m.api.last.resolve();
  await settle();
  expect(m.ui.state.phase).toBe("connected");
  return m;
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); });
afterEach(() => { vi.useRealTimers(); });

describe("log da sessão", () => {
  it("informa o arquivo ao conectar e limpa quando a sessão acaba", async () => {
    const m = make();
    m.api.logPath = "/logs/web-01/2026-11-13_120000.log";
    m.c.start();
    await settle();
    m.api.last.resolve();
    await settle();
    expect(m.ui.logs.at(-1)).toBe("/logs/web-01/2026-11-13_120000.log");
    m.api.remoteClose(m.api.last, { kind: "exited", code: 0 });
    await settle();
    expect(m.ui.logs.at(-1)).toBeNull();
  });

  it("sem log (desligado), informa null", async () => {
    const m = await connected();
    expect(m.ui.logs.at(-1)).toBeNull();
  });
});

describe("túneis da sessão", () => {
  const status: ForwardStatus[] = [
    { forward: { kind: "local", bind_port: 8080, dest_host: "db", dest_port: 5432 }, error: null, closed: false, adhoc: false },
    { forward: { kind: "dynamic", bind_port: 1080 }, error: "porta em uso", closed: false, adhoc: false },
  ];

  it("repassa o resultado ao abrir e esvazia quando a sessão acaba", async () => {
    const m = make();
    m.c.start();
    await settle();
    m.api.last.resolve();
    m.api.forwardsCb?.(status);
    await settle();
    expect(m.ui.forwards.at(-1)).toEqual(status);
    m.api.remoteClose(m.api.last, { kind: "exited", code: 0 });
    await settle();
    expect(m.ui.forwards.at(-1)).toEqual([]);
  });

  it("fechar e reabrir um túnel vai para a sessão conectada (e só para ela)", async () => {
    const m = make();
    m.c.tunnel("close", 0); // ainda não conectou
    m.c.start();
    await settle();
    m.c.tunnel("close", 0); // conectando
    m.api.last.resolve();
    await settle();
    m.c.tunnel("close", 1);
    m.c.tunnel("reopen", 1);
    expect(m.api.tunnelCalls).toEqual([
      { action: "close", id: m.api.last.sessionId, index: 1 },
      { action: "reopen", id: m.api.last.sessionId, index: 1 },
    ]);
    m.api.remoteClose(m.api.last, { kind: "exited", code: 0 });
    await settle();
    m.c.tunnel("close", 0); // sessão encerrada
    expect(m.api.tunnelCalls).toHaveLength(2);
  });

  it("o túnel avulso só vai para a sessão conectada", async () => {
    const m = make();
    const f = { kind: "dynamic" as const, bind_port: 1080 };
    m.c.openTunnel(f); // ainda não conectou
    m.c.start();
    await settle();
    m.api.last.resolve();
    await settle();
    m.c.openTunnel(f);
    expect(m.api.opened).toEqual([{ id: m.api.last.sessionId, forward: f }]);
    m.api.remoteClose(m.api.last, { kind: "exited", code: 0 });
    await settle();
    m.c.openTunnel(f);
    expect(m.api.opened).toHaveLength(1);
  });

  it("ignora o resultado de uma sessão que já foi substituída", async () => {
    const m = make();
    m.c.start();
    await settle();
    const old = m.api.forwardsCb;
    m.api.last.resolve();
    await settle();
    m.c.dispose();
    const before = m.ui.forwards.length;
    old?.(status);
    expect(m.ui.forwards.length).toBe(before);
  });
});

describe("backoff", () => {
  it("segue a tabela e repete o último valor", () => {
    expect([0, 1, 2, 3, 4, 5].map(backoffMs)).toEqual([1000, 2000, 4000, 8000, 15000, 30000]);
    expect(backoffMs(6)).toBe(30000);
    expect(backoffMs(10_000)).toBe(30000);
    expect(backoffMs(-3)).toBe(1000);
  });
  it("é monotônica e o limite de tentativas bate com a tabela", () => {
    for (let i = 1; i < 20; i++) expect(backoffMs(i)).toBeGreaterThanOrEqual(backoffMs(i - 1));
    expect(MAX_AUTO_ATTEMPTS).toBe(BACKOFF_MS.length);
  });
});

describe("caminho feliz", () => {
  it("conecta, encaminha saída, entrada (UTF-8) e resize", async () => {
    const { api, ui, c } = await connected();
    const id = api.last.sessionId;
    api.last.onOutput(new Uint8Array([104, 105]));
    expect(ui.written.at(-1)).toEqual(new Uint8Array([104, 105]));
    c.input("olá ✓\r");
    expect(api.writes).toEqual([{ id, text: "olá ✓\r" }]);
    c.resize(120, 40);
    expect(api.resizes).toEqual([{ id, cols: 120, rows: 40 }]);
    expect(ui.states.map((s) => s.phase)).toEqual(["connecting", "connected"]);
  });
  it("entrada e resize são ignorados fora de 'connected'", async () => {
    const { api, c } = make();
    c.start();
    await settle();
    c.input("x");
    c.resize(1, 1);
    expect(api.writes).toEqual([]);
    expect(api.resizes).toEqual([]);
  });
  it("dispose fecha a sessão uma única vez e é idempotente", async () => {
    const { api, c } = await connected();
    c.dispose();
    c.dispose();
    expect(api.closed).toEqual(["s1"]);
  });
});

describe("fim do shell vs queda", () => {
  it("exit encerra e NUNCA reconecta sozinho, mesmo com auto-reconexão", async () => {
    const { api, ui } = await connected({ auto: true });
    api.remoteClose(api.last, { kind: "exited", code: 3 });
    expect(ui.state).toEqual({ phase: "ended", code: 3 });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(api.opens).toHaveLength(1);
    expect(ui.text).toContain("código 3");
  });
  it("Enter reconecta após o fim, com nova sessão e a anterior já encerrada", async () => {
    const { api, ui, c } = await connected();
    api.remoteClose(api.last, { kind: "exited", code: 0 });
    c.input("a"); // outras teclas não fazem nada
    await settle();
    expect(api.opens).toHaveLength(1);
    c.input("\r");
    await settle();
    expect(api.opens).toHaveLength(2);
    expect(api.last.sessionId).toBe("s2");
    api.last.resolve();
    await settle();
    expect(ui.state.phase).toBe("connected");
  });
  it("queda sem auto-reconexão fica em espera manual (sem retryAt)", async () => {
    const { api, ui } = await connected();
    api.remoteClose(api.last, { kind: "dropped", message: "rede" });
    expect(ui.state).toEqual({ phase: "dropped", message: "rede", attempt: 0 });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(api.opens).toHaveLength(1);
  });
  it("fechamento local é ignorado", async () => {
    const { api, ui } = await connected();
    const before = ui.states.length;
    api.remoteClose(api.last, { kind: "local" });
    expect(ui.states).toHaveLength(before);
  });
});

describe("auto-reconexão com recuo", () => {
  it("agenda a 1ª tentativa em 1s com retryAt exato", async () => {
    const { api, ui } = await connected({ auto: true });
    const t0 = Date.now();
    api.remoteClose(api.last, { kind: "dropped", message: "rede" });
    expect(ui.state).toEqual({ phase: "dropped", message: "rede", retryAt: t0 + 1000, attempt: 1 });
    await vi.advanceTimersByTimeAsync(999);
    expect(api.opens).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.opens).toHaveLength(2);
  });

  it("falhas consecutivas escalam 1,2,4,8,15,30s e param após o limite", async () => {
    const { api, ui } = await connected({ auto: true });
    api.remoteClose(api.last, { kind: "dropped", message: "rede" });
    const waits: number[] = [];
    for (let i = 0; i < MAX_AUTO_ATTEMPTS; i++) {
      const s = ui.state;
      if (s.phase !== "dropped" || s.retryAt === undefined) throw new Error(`sem retry na rodada ${i}`);
      waits.push(s.retryAt - Date.now());
      await vi.advanceTimersByTimeAsync(s.retryAt - Date.now());
      api.last.reject(msg("recusada"));
      await settle();
    }
    expect(waits).toEqual([...BACKOFF_MS]);
    expect(ui.state).toMatchObject({ phase: "dropped", attempt: MAX_AUTO_ATTEMPTS });
    expect((ui.state as { retryAt?: number }).retryAt).toBeUndefined();
    const opens = api.opens.length;
    await vi.advanceTimersByTimeAsync(24 * 3600_000);
    expect(api.opens).toHaveLength(opens);
  });

  it("reconexão bem-sucedida escreve aviso e volta a 'connected'", async () => {
    const { api, ui } = await connected({ auto: true });
    api.remoteClose(api.last, { kind: "dropped", message: "rede" });
    await vi.advanceTimersByTimeAsync(1000);
    api.last.resolve();
    await settle();
    expect(ui.state.phase).toBe("connected");
    expect(ui.text).toContain("reconectado");
  });

  it("sessão estável (>=30s) zera o contador; instável escala", async () => {
    const { api, ui } = await connected({ auto: true });
    // 1ª queda
    api.remoteClose(api.last, { kind: "dropped", message: "x" });
    expect((ui.state as { retryAt: number }).retryAt - Date.now()).toBe(1000);
    await vi.advanceTimersByTimeAsync(1000);
    api.last.resolve();
    await settle();
    // cai de novo logo (instável): atraso 2s
    api.remoteClose(api.last, { kind: "dropped", message: "x" });
    expect((ui.state as { retryAt: number }).retryAt - Date.now()).toBe(2000);
    await vi.advanceTimersByTimeAsync(2000);
    api.last.resolve();
    await settle();
    // agora fica estável
    await vi.advanceTimersByTimeAsync(STABLE_AFTER_MS);
    api.remoteClose(api.last, { kind: "dropped", message: "x" });
    expect((ui.state as { retryAt: number }).retryAt - Date.now()).toBe(1000);
  });

  it("a opção é lida a cada queda (alternar vale na hora)", async () => {
    let auto = false;
    const { api, ui, c } = await connected({ auto: () => auto });
    api.remoteClose(api.last, { kind: "dropped", message: "a" });
    expect((ui.state as { retryAt?: number }).retryAt).toBeUndefined();

    c.reconnect(); await settle();
    api.last.resolve(); await settle();
    auto = true;
    api.remoteClose(api.last, { kind: "dropped", message: "b" });
    expect((ui.state as { retryAt?: number }).retryAt).toBeDefined();

    auto = false; // desligar no meio da espera não cancela o timer já agendado...
    await vi.advanceTimersByTimeAsync(1000);
    expect(api.opens).toHaveLength(3);
    api.last.resolve(); await settle();
    api.remoteClose(api.last, { kind: "dropped", message: "c" }); // ...mas vale para a próxima queda
    expect((ui.state as { retryAt?: number }).retryAt).toBeUndefined();
  });

  it("cancelRetry mantém em espera manual e Enter ainda reconecta", async () => {
    const { api, ui, c } = await connected({ auto: true });
    api.remoteClose(api.last, { kind: "dropped", message: "rede" });
    c.cancelRetry();
    expect((ui.state as { retryAt?: number }).retryAt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.opens).toHaveLength(1);
    c.input("\r");
    await settle();
    expect(api.opens).toHaveLength(2);
  });

  it("falha transitória na 1ª conexão também é repetida; auth/host key/cofre não", async () => {
    const m = make({ auto: true });
    m.c.start();
    await settle();
    m.api.last.reject(msg("connection refused"));
    await settle();
    expect(m.ui.state).toMatchObject({ phase: "dropped", attempt: 1 });
    expect((m.ui.state as { retryAt?: number }).retryAt).toBeDefined();

    const fatal: CmdError[] = [
      { kind: "auth_failed" },
      { kind: "host_key_changed", host: "h", port: 22, expected: "a", got: "b" },
      { kind: "vault_locked" },
    ];
    for (const err of fatal) {
      const f = make({ auto: true });
      f.c.start();
      await settle();
      f.api.last.reject(err);
      await settle();
      expect(f.ui.state.phase, err.kind).toBe("failed");
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(f.api.opens, err.kind).toHaveLength(1);
    }
  });
});

describe("falhas ao conectar", () => {
  it("auth_failed é 'failed' retentável manualmente; host_key_changed não", async () => {
    const a = make();
    a.c.start(); await settle();
    a.api.last.reject({ kind: "auth_failed" }); await settle();
    expect(a.ui.state).toEqual({ phase: "failed", message: "autenticação recusada", retriable: true });
    a.c.input("\r"); await settle();
    expect(a.api.opens).toHaveLength(2);

    const b = make();
    b.c.start(); await settle();
    b.api.last.reject({ kind: "host_key_changed", host: "h", port: 22, expected: "a", got: "b" }); await settle();
    expect(b.ui.state).toMatchObject({ phase: "failed", retriable: false });
    expect(b.ui.text).toContain("ALERTA");
    b.c.input("\r"); await settle();
    expect(b.api.opens).toHaveLength(1);
  });
});

describe("confiança de host e passphrase", () => {
  const unknown: CmdError = { kind: "host_key_unknown", host: "salto", port: 2201, fingerprint: "SHA256:abc" };

  it("confia no host do salto (não no destino) e repete com o mesmo id de sessão", async () => {
    const { api, ui, c } = make();
    ui.trustAnswers = [true];
    c.start(); await settle();
    api.opens[0].reject(unknown); await settle();
    expect(ui.trustAsked).toEqual([{ host: "salto", port: 2201, fp: "SHA256:abc" }]);
    expect(api.trusted).toEqual([{ host: "salto", port: 2201, fp: "SHA256:abc" }]);
    expect(api.opens).toHaveLength(2);
    expect(api.opens[1].sessionId).toBe(api.opens[0].sessionId);
    api.last.resolve(); await settle();
    expect(ui.state.phase).toBe("connected");
  });
  it("recusar a confiança não grava nada e termina em 'failed'", async () => {
    const { api, ui, c } = make();
    ui.trustAnswers = [false];
    c.start(); await settle();
    api.last.reject(unknown); await settle();
    expect(api.trusted).toEqual([]);
    expect(ui.state).toEqual({ phase: "failed", message: "host não confiado", retriable: true });
  });
  it("não entra em laço se o servidor continuar devolvendo host desconhecido", async () => {
    const { api, ui, c } = make();
    ui.trustAnswers = [true, true, true, true, true];
    c.start(); await settle();
    for (let i = 0; i < 6 && api.opens.length > i; i++) { api.opens[i].reject(unknown); await settle(); }
    expect(api.opens.length).toBeLessThanOrEqual(4);
    expect(ui.state.phase).toBe("failed");
  });
  it("pede a passphrase, repete com ela e lembra dela nas reconexões", async () => {
    const { api, ui, c } = make();
    ui.passphraseAnswers = ["segredo"];
    c.start(); await settle();
    api.last.reject({ kind: "passphrase_required", path: "/k" }); await settle();
    expect(api.last.passphrase).toBe("segredo");
    api.last.resolve(); await settle();
    api.remoteClose(api.last, { kind: "dropped", message: "x" });
    c.reconnect(); await settle();
    expect(api.last.passphrase).toBe("segredo");
    expect(ui.passphraseAsked).toBe(1);
  });
  it("cancelar a passphrase termina em 'failed'", async () => {
    const { api, ui, c } = make();
    ui.passphraseAnswers = [null];
    c.start(); await settle();
    api.last.reject({ kind: "passphrase_required", path: "/k" }); await settle();
    expect(ui.state).toEqual({ phase: "failed", message: "passphrase não informada", retriable: true });
  });
});

describe("corridas", () => {
  it("dispose durante a conexão: a sessão que terminar de abrir é fechada", async () => {
    const { api, ui, c } = make();
    c.start(); await settle();
    const statesBefore = ui.states.length;
    c.dispose();
    api.last.resolve(); await settle();
    expect(api.closed).toEqual(["s1"]);
    expect(api.live.size).toBe(0);
    expect(ui.states).toHaveLength(statesBefore);
  });
  it("dispose conectado: eventos tardios são ignorados e não há timers", async () => {
    const { api, ui, c } = await connected({ auto: true });
    const p = api.last;
    c.dispose();
    const states = ui.states.length;
    p.onOutput(new Uint8Array([1]));
    p.onClose({ kind: "dropped", message: "tarde" });
    await vi.advanceTimersByTimeAsync(3600_000);
    expect(api.opens).toHaveLength(1);
    expect(ui.states).toHaveLength(states);
  });
  it("reconexão manual substitui a sessão: eventos da antiga são ignorados", async () => {
    const { api, ui, c } = await connected({ auto: true });
    const old = api.last;
    c.reconnect(); await settle();
    expect(api.closed).toEqual(["s1"]);
    api.last.resolve(); await settle();
    const before = ui.states.length;
    old.onClose({ kind: "dropped", message: "da antiga" }); // não pode agendar retry
    old.onOutput(new Uint8Array([65]));
    expect(ui.states).toHaveLength(before);
    expect(ui.text).not.toContain("da antiga");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.opens).toHaveLength(2);
  });
  it("reconnect() enquanto conecta é ignorado (nenhum open extra)", async () => {
    const { api, c } = make();
    c.start(); await settle();
    c.reconnect(); c.reconnect(); await settle();
    expect(api.opens).toHaveLength(1);
  });
  it("fim da sessão antes da resposta do open é aplicado depois dela", async () => {
    const a = make({ auto: true });
    a.c.start(); await settle();
    const p = a.api.last;
    p.onOutput(new Uint8Array([79, 75])); // saída antes do open resolver chega
    expect(a.ui.written.at(-1)).toEqual(new Uint8Array([79, 75]));
    p.onClose({ kind: "dropped", message: "cedo" });
    p.resolve(); await settle();
    expect(a.ui.state).toMatchObject({ phase: "dropped", message: "cedo" });
    expect((a.ui.state as { retryAt?: number }).retryAt).toBeDefined();

    const b = make();
    b.c.start(); await settle();
    b.api.last.onClose({ kind: "exited", code: 1 });
    b.api.last.resolve(); await settle();
    expect(b.ui.state).toEqual({ phase: "ended", code: 1 });
  });
  it("reconectar durante a espera do retry cancela o timer: exatamente um open novo", async () => {
    const { api, c } = await connected({ auto: true });
    api.remoteClose(api.last, { kind: "dropped", message: "x" });
    expect(vi.getTimerCount()).toBe(1);
    c.reconnect(); await settle();
    expect(vi.getTimerCount()).toBe(0);
    expect(api.opens).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(api.opens).toHaveLength(2);
  });
  it("dispose durante a espera do retry cancela o timer", async () => {
    const { api, c } = await connected({ auto: true });
    api.remoteClose(api.last, { kind: "dropped", message: "x" });
    expect(vi.getTimerCount()).toBe(1);
    c.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(3600_000);
    expect(api.opens).toHaveLength(1);
  });
  it("dispose durante o diálogo de confiança: nada é gravado nem reaberto", async () => {
    const { api, ui, c } = make();
    let answer!: (v: boolean) => void;
    ui.confirmTrust = () => new Promise<boolean>((r) => { answer = r; });
    c.start(); await settle();
    api.last.reject({ kind: "host_key_unknown", host: "h", port: 22, fingerprint: "f" }); await settle();
    c.dispose();
    answer(true); await settle();
    expect(api.trusted).toEqual([]);
    expect(api.opens).toHaveLength(1);
  });
  it("chamadas após dispose não tocam a API", async () => {
    const { api, c } = await connected();
    c.dispose();
    const calls = api.writes.length + api.resizes.length + api.opens.length;
    c.input("x"); c.resize(1, 1); c.reconnect(); c.cancelRetry(); c.start();
    await settle();
    expect(api.writes.length + api.resizes.length + api.opens.length).toBe(calls);
  });
});

// ---- fuzz com semente: sequências aleatórias de eventos, checando invariantes a cada passo ----

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

describe("fuzz de invariantes", () => {
  const SEEDS = 250;
  const STEPS = 70;

  for (let seed = 1; seed <= SEEDS; seed++) {
    it(`semente ${seed}`, async () => {
      const r = rng(seed);
      const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
      const api = new FakeApi();
      const ui = new FakeUi();
      let auto = r() < 0.5;
      let n = 0;
      const c = new SessionController(api, ui, { connId: "c", autoReconnect: () => auto, newId: () => `s${++n}` });
      let disposed = false;
      let statesAfterDispose = 0;
      c.start();
      await settle();

      const errors: CmdError[] = [
        msg("rede"), { kind: "auth_failed" }, { kind: "vault_locked" },
        { kind: "host_key_changed", host: "h", port: 22, expected: "a", got: "b" },
        { kind: "host_key_unknown", host: "h", port: 22, fingerprint: "f" },
        { kind: "passphrase_required", path: "/k" },
      ];

      for (let step = 0; step < STEPS; step++) {
        const pendings = api.opens.filter((o) => !o.settled);
        const action = pick(["resolve", "reject", "dropped", "exited", "local", "reconnect", "input", "time", "toggleAuto", "cancel", "dispose", "staleEvent"]);
        const opensBefore = api.opens.length;
        const statesBefore = ui.states.length;
        switch (action) {
          case "resolve": if (pendings.length) pick(pendings).resolve(); break;
          case "reject": if (pendings.length) pick(pendings).reject(pick(errors)); break;
          case "dropped": case "exited": case "local": {
            const live = api.opens.filter((o) => api.live.has(o.sessionId));
            if (live.length) api.remoteClose(pick(live), action === "dropped" ? { kind: "dropped", message: "q" } : action === "exited" ? { kind: "exited", code: 1 } : { kind: "local" });
            break;
          }
          case "reconnect": c.reconnect(); break;
          case "input": c.input(pick(["\r", "a", "ls\n"])); break;
          case "time": await vi.advanceTimersByTimeAsync(pick([0, 500, 1000, 5000, 31_000])); break;
          case "toggleAuto": auto = !auto; break;
          case "cancel": c.cancelRetry(); break;
          case "dispose": c.dispose(); disposed = true; break;
          case "staleEvent": {
            const old = api.opens.slice(0, -1);
            if (old.length) { const o = pick(old); o.onOutput(new Uint8Array([1])); o.onClose({ kind: "dropped", message: "velha" }); }
            break;
          }
        }
        await settle();

        // invariantes
        expect(api.live.size, `seed ${seed} passo ${step} (${action}): sessões vivas`).toBeLessThanOrEqual(1);
        if (disposed) {
          if (action !== "dispose") {
            expect(api.opens.length, `seed ${seed} passo ${step}: open após dispose`).toBe(opensBefore);
            statesAfterDispose += ui.states.length - statesBefore;
          }
          expect(api.live.size, `seed ${seed} passo ${step}: sessão órfã após dispose`).toBe(0);
        }
        // Um fechamento nosso só ocorre para sessões que existem.
        for (const id of api.closed) expect(id).toMatch(/^s\d+$/);
      }
      expect(statesAfterDispose).toBe(0);
      c.dispose();
      expect(vi.getTimerCount(), "timers pendentes após dispose").toBe(0);
      await vi.advanceTimersByTimeAsync(3600_000);
      await settle();
      expect(api.live.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  }
});

describe("autenticação interativa (keyboard-interactive)", () => {
  const request: PromptRequest = {
    id: "p1", host: "10.0.0.5", user: "alice", name: "Verificação em duas etapas", instructions: "Abra o app autenticador",
    prompts: [{ prompt: "Verification code: ", echo: true }],
  };

  it("repassa a pergunta do servidor à interface e devolve as respostas ao backend", async () => {
    const { api, ui, c } = make();
    ui.promptAnswers = [["123456"]];
    c.start();
    await settle();
    // O backend pergunta no meio do `open`; a resposta volta pelo mesmo canal.
    await expect(api.last.askPrompt(request)).resolves.toEqual(["123456"]);
    expect(ui.prompts).toEqual([request]);
    api.last.resolve();
    await settle();
    expect(ui.state.phase).toBe("connected");
  });

  it("o usuário cancelou: a interface devolve null e o backend recebe o cancelamento", async () => {
    const { api, ui, c } = make();
    ui.promptAnswers = [null];
    c.start();
    await settle();
    await expect(api.last.askPrompt(request)).resolves.toBeNull();
    api.last.reject({ kind: "auth_cancelled" } as CmdError);
    await settle();
    expect(ui.state.phase).toBe("failed");
    expect(ui.state).toMatchObject({ retriable: true, message: "autenticação cancelada" });
  });

  it("cancelar NÃO dispara a reconexão automática (nem pergunta o código de novo sozinha)", async () => {
    const { api, ui, c } = make({ auto: true });
    ui.promptAnswers = [null];
    c.start();
    await settle();
    api.last.reject({ kind: "auth_cancelled" } as CmdError);
    await settle();
    const opensBefore = api.opens.length;
    await vi.advanceTimersByTimeAsync(60_000); // bem além do backoff
    expect(api.opens.length).toBe(opensBefore);
    expect(ui.state.phase).toBe("failed");
  });

  it("várias rodadas (senha e depois código) são repassadas em ordem", async () => {
    const { api, ui, c } = make();
    ui.promptAnswers = [["senha"], ["654321"]];
    c.start();
    await settle();
    const a = await api.last.askPrompt({ ...request, id: "p1", prompts: [{ prompt: "Password: ", echo: false }] });
    const b = await api.last.askPrompt({ ...request, id: "p2" });
    expect([a, b]).toEqual([["senha"], ["654321"]]);
    expect(ui.prompts.map((p) => p.id)).toEqual(["p1", "p2"]);
  });
});

describe("entrada vinda da transmissão de digitação", () => {
  it("escreve numa sessão conectada", async () => {
    const { api, c } = await connected();
    expect(c.inputFromBroadcast("ls\r")).toBe(true);
    expect(api.writes.at(-1)).toEqual({ id: api.last.sessionId, text: "ls\r" });
  });

  it("nunca reconecta: o Enter transmitido não acorda uma sessão encerrada, caída ou que falhou", async () => {
    const m = await connected();
    m.api.remoteClose(m.api.last, { kind: "exited", code: 0 });
    await settle();
    expect(m.ui.state.phase).toBe("ended");
    const opens = m.api.opens.length;
    expect(m.c.inputFromBroadcast("\r")).toBe(false);
    expect(m.api.opens.length).toBe(opens); // o `input` normal reconectaria; este não
    expect(m.api.writes).toEqual([]);

    const f = make();
    f.c.start();
    await settle();
    f.api.last.reject({ kind: "auth_failed" } as CmdError);
    await settle();
    expect(f.ui.state.phase).toBe("failed");
    const fopens = f.api.opens.length;
    expect(f.c.inputFromBroadcast("\r")).toBe(false);
    expect(f.api.opens.length).toBe(fopens);
  });

  it("não escreve enquanto conecta nem depois de descartada", async () => {
    const m = make();
    m.c.start();
    await settle();
    expect(m.c.inputFromBroadcast("x")).toBe(false); // ainda conectando
    m.api.last.resolve();
    await settle();
    m.c.dispose();
    expect(m.c.inputFromBroadcast("x")).toBe(false);
    expect(m.api.writes).toEqual([]);
  });
});
