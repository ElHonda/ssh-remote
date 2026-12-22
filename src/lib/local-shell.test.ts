import { describe, expect, it } from "vitest";
import { isLocalShellId, LOCAL_SHELL_ID, localShellTitle } from "./local-shell";

describe("terminal local", () => {
  it("o texto muda por sistema: Terminal local no Windows, Shell local no Linux e no macOS", () => {
    expect(localShellTitle({ os: "windows", label: "PowerShell" })).toBe("Terminal local (PowerShell)");
    expect(localShellTitle({ os: "linux", label: "bash" })).toBe("Shell local (bash)");
    expect(localShellTitle({ os: "macos", label: "zsh" })).toBe("Shell local (zsh)");
  });

  it("só o id reservado é o terminal local", () => {
    expect(isLocalShellId(LOCAL_SHELL_ID)).toBe(true);
    expect(isLocalShellId("local:outro")).toBe(false);
    expect(isLocalShellId("abc-123")).toBe(false);
    expect(isLocalShellId(undefined)).toBe(false);
  });
});
