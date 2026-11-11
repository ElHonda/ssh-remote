import type { Node } from "../types";

/**
 * Paleta de destaque das conexões e pastas. Guardamos o **id** (não o hexadecimal): o tom pode ser
 * ajustado por tema sem mexer nos dados salvos. São tons médios, legíveis sobre fundo claro e escuro.
 */
export const PALETTE = [
  { id: "red", label: "Vermelho", hex: "#f87171" },
  { id: "orange", label: "Laranja", hex: "#fb923c" },
  { id: "amber", label: "Âmbar", hex: "#fbbf24" },
  { id: "green", label: "Verde", hex: "#4ade80" },
  { id: "teal", label: "Turquesa", hex: "#2dd4bf" },
  { id: "blue", label: "Azul", hex: "#60a5fa" },
  { id: "indigo", label: "Índigo", hex: "#818cf8" },
  { id: "purple", label: "Roxo", hex: "#c084fc" },
  { id: "pink", label: "Rosa", hex: "#f472b6" },
  { id: "gray", label: "Cinza", hex: "#94a3b8" },
] as const;

export type ColorId = (typeof PALETTE)[number]["id"];

const HEX = new Map<string, string>(PALETTE.map((c) => [c.id, c.hex]));

/** Hexadecimal do id da paleta; undefined para vazio ou id desconhecido (arquivo de uma versão futura). */
export const colorHex = (id: string | null | undefined): string | undefined => (id ? HEX.get(id) : undefined);

export interface NodeColor {
  hex: string;
  /** true = veio de uma pasta de cima, não do próprio item. */
  inherited: boolean;
}

/** Cor exibida de cada nó: a própria ou, na falta, a da pasta mais próxima que tem uma. */
export function displayColors(nodes: Node[]): Record<string, NodeColor> {
  const out: Record<string, NodeColor> = {};
  const walk = (list: Node[], inherited: string | undefined) => {
    for (const n of list) {
      const own = colorHex(n.color);
      const hex = own ?? inherited;
      if (hex) out[n.id] = { hex, inherited: !own };
      if (n.kind === "folder") walk(n.children, hex);
    }
  };
  walk(nodes, undefined);
  return out;
}
