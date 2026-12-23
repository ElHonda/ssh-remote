import { describe, expect, it } from "vitest";
import { distroLabel, validDistroName } from "./wsl";

describe("WSL", () => {
  it("valida o nome da distribuição como o backend", () => {
    for (const ok of ["Ubuntu", "Ubuntu-22.04", "my_distro", "Pengwin Linux"]) expect(validDistroName(ok), ok).toBe(true);
    for (const bad of ["", " x", "x ", "a;b", "a\\b", "a/b", "a\nb", "a".repeat(129)]) expect(validDistroName(bad), bad).toBe(false);
  });

  it("descreve a distro na lista de escolha", () => {
    expect(distroLabel({ name: "Ubuntu", default: true, running: true, version: 2 })).toBe("Ubuntu (padrão, em execução, WSL 2)");
    expect(distroLabel({ name: "Debian", default: false, running: false, version: 1 })).toBe("Debian (parada, WSL 1)");
    expect(distroLabel({ name: "X", default: false, running: false, version: null })).toBe("X (parada)");
  });
});
