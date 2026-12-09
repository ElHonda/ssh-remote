import { describe, expect, it } from "vitest";
import { parseOsc7 } from "./osc7";

describe("OSC 7 (pasta atual do shell)", () => {
  it("lê o caminho de file://host/pasta", () => {
    expect(parseOsc7("file://web-01/home/ana")).toBe("/home/ana");
    expect(parseOsc7("file:///var/log")).toBe("/var/log");
    expect(parseOsc7("file://host/")).toBe("/");
  });
  it("decodifica %XX (espaços, acentos)", () => {
    expect(parseOsc7("file://h/home/ana/meu%20projeto")).toBe("/home/ana/meu projeto");
    expect(parseOsc7("file://h/dados/a%C3%A7%C3%A3o")).toBe("/dados/ação");
  });
  it("recusa o que não é uma pasta válida", () => {
    for (const bad of ["", "http://h/x", "file://h", "file://h/a%00b", "file://h/a%0Ab", "file://h/%E0%A4%A", `file://h/${"a".repeat(5000)}`]) expect(parseOsc7(bad), bad).toBeNull();
  });
});
