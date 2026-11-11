import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const conf = JSON.parse(readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8")) as {
  app: { windows: { dragDropEnabled?: boolean }[] };
};

describe("tauri.conf.json", () => {
  it("desliga o drag-and-drop de arquivos do Tauri na janela principal", () => {
    // Com o padrão (true), o WebView2 do Windows entrega os arrastos ao Tauri em vez da página:
    // nem o react-arborist (mover na árvore) nem o dockview (abas, painéis) recebem `drop`.
    // O app não usa soltar arquivos na janela (importar usa o seletor de arquivos).
    expect(conf.app.windows[0].dragDropEnabled).toBe(false);
  });
});
