import { describe, expect, it } from "vitest";
import { looksFailed } from "./command-result";

describe("looksFailed", () => {
  it.each([
    "bash: foo: command not found",
    "-bash: foo: command not found",
    "zsh: command not found: foo",
    "Command 'foo' not found, did you mean:",
    "foo: comando não encontrado",
    "ls: cannot access '/x': No such file or directory",
    "cat: /etc/shadow: Permission denied",
    "bash: cd: /nada: No such file or directory",
    "ls: invalid option -- 'z'",
    "grep: unrecognized option '--foo'",
    "bash: syntax error near unexpected token `)'",
    "rm: missing operand",
    "\x1b[31mbash: x: command not found\x1b[0m",
    "sh: 1: foo: not found\r\n",
  ])("reconhece falha: %s", (out) => {
    expect(looksFailed(out)).toBe(true);
  });

  it.each([
    "",
    "total 8\r\ndrwxr-xr-x 2 u u 4096 nov 17 10:00 .",
    "up 3 days, 2 users",
    "linha-12",
    "nginx.service - active (running)",
  ])("não confunde saída normal com falha: %j", (out) => {
    expect(looksFailed(out)).toBe(false);
  });
});
