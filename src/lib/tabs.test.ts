import { describe, expect, it } from "vitest";
import { normalizeCustomTitle, shouldConfirmClose, shouldConfirmCloseWindow, tabTitle } from "./tabs";
import { registerSession, sessionPhase } from "./session-registry";

const ask = { confirm_close_session: true };
const quiet = { confirm_close_session: false };

describe("shouldConfirmClose", () => {
  it("pergunta só quando a sessão está conectada e o aviso está ligado", () => {
    expect(shouldConfirmClose("connected", ask)).toBe(true);
    expect(shouldConfirmClose("connected", quiet)).toBe(false);
  });
  it.each(["connecting", "ended", "dropped", "failed"] as const)("não pergunta com a sessão em %s", (phase) => {
    expect(shouldConfirmClose(phase, ask)).toBe(false);
  });
  it("não pergunta sem sessão registrada", () => {
    expect(shouldConfirmClose(undefined, ask)).toBe(false);
  });
});

describe("shouldConfirmCloseWindow", () => {
  it("pergunta só com aviso ligado e ao menos uma sessão conectada", () => {
    expect(shouldConfirmCloseWindow(1, ask)).toBe(true);
    expect(shouldConfirmCloseWindow(3, ask)).toBe(true);
    expect(shouldConfirmCloseWindow(0, ask)).toBe(false);
    expect(shouldConfirmCloseWindow(2, quiet)).toBe(false);
  });
});

describe("tabTitle", () => {
  it("usa o nome personalizado, ignorando vazio e espaços", () => {
    expect(tabTitle("web-01", "logs")).toBe("logs");
    expect(tabTitle("web-01", "  logs  ")).toBe("logs");
    expect(tabTitle("web-01", "   ")).toBe("web-01");
    expect(tabTitle("web-01", null)).toBe("web-01");
    expect(tabTitle("web-01")).toBe("web-01");
  });
});

describe("normalizeCustomTitle", () => {
  it("apara, limita o tamanho e trata vazio como 'sem nome personalizado'", () => {
    expect(normalizeCustomTitle("  deploy  ")).toBe("deploy");
    expect(normalizeCustomTitle("   ")).toBeNull();
    expect(normalizeCustomTitle("x".repeat(200))).toHaveLength(80);
  });
});

describe("session-registry", () => {
  it("devolve a fase atual e esquece o painel ao desregistrar", () => {
    let phase: "connecting" | "connected" = "connecting";
    const off = registerSession("p1", () => phase);
    expect(sessionPhase("p1")).toBe("connecting");
    phase = "connected";
    expect(sessionPhase("p1")).toBe("connected");
    off();
    expect(sessionPhase("p1")).toBeUndefined();
  });
  it("um registro antigo não remove o novo do mesmo painel", () => {
    const offOld = registerSession("p2", () => "connected");
    registerSession("p2", () => "ended");
    offOld();
    expect(sessionPhase("p2")).toBe("ended");
  });
});
