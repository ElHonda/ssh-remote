import type { ITheme } from "@xterm/xterm";

export interface TerminalScheme {
  id: string;
  label: string;
  kind: "dark" | "light";
  colors: Required<Pick<ITheme,
    "background" | "foreground" | "cursor" | "selectionBackground" |
    "black" | "red" | "green" | "yellow" | "blue" | "magenta" | "cyan" | "white" |
    "brightBlack" | "brightRed" | "brightGreen" | "brightYellow" | "brightBlue" | "brightMagenta" | "brightCyan" | "brightWhite"
  >>;
}

/** Atalho para escrever as 16 cores ANSI em ordem: normais (preto…branco) e brilhantes. */
const ansi = (n: string[], b: string[]) => ({
  black: n[0], red: n[1], green: n[2], yellow: n[3], blue: n[4], magenta: n[5], cyan: n[6], white: n[7],
  brightBlack: b[0], brightRed: b[1], brightGreen: b[2], brightYellow: b[3], brightBlue: b[4], brightMagenta: b[5], brightCyan: b[6], brightWhite: b[7],
});

export const SCHEMES: TerminalScheme[] = [
  {
    id: "sshr-dark", label: "SSH Remote (escuro)", kind: "dark",
    colors: {
      background: "#0a0f1c", foreground: "#dbe4f3", cursor: "#4f9dff", selectionBackground: "#27406b",
      ...ansi(["#1b2338", "#f87171", "#4ade80", "#fbbf24", "#60a5fa", "#c084fc", "#2dd4bf", "#dbe4f3"],
        ["#4a5578", "#fca5a5", "#86efac", "#fde047", "#93c5fd", "#d8b4fe", "#5eead4", "#ffffff"]),
    },
  },
  {
    id: "sshr-light", label: "SSH Remote (claro)", kind: "light",
    colors: {
      background: "#fbfcfe", foreground: "#1f2937", cursor: "#2563eb", selectionBackground: "#cfe0ff",
      ...ansi(["#1f2937", "#b91c1c", "#15803d", "#a16207", "#1d4ed8", "#7e22ce", "#0e7490", "#d1d5db"],
        ["#4b5563", "#dc2626", "#16a34a", "#ca8a04", "#2563eb", "#9333ea", "#0891b2", "#f3f4f6"]),
    },
  },
  {
    id: "dracula", label: "Dracula", kind: "dark",
    colors: {
      background: "#282a36", foreground: "#f8f8f2", cursor: "#f8f8f2", selectionBackground: "#44475a",
      ...ansi(["#21222c", "#ff5555", "#50fa7b", "#f1fa8c", "#bd93f9", "#ff79c6", "#8be9fd", "#f8f8f2"],
        ["#6272a4", "#ff6e6e", "#69ff94", "#ffffa5", "#d6acff", "#ff92df", "#a4ffff", "#ffffff"]),
    },
  },
  {
    id: "nord", label: "Nord", kind: "dark",
    colors: {
      background: "#2e3440", foreground: "#d8dee9", cursor: "#d8dee9", selectionBackground: "#434c5e",
      ...ansi(["#3b4252", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#88c0d0", "#e5e9f0"],
        ["#4c566a", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#8fbcbb", "#eceff4"]),
    },
  },
  {
    id: "gruvbox-dark", label: "Gruvbox (escuro)", kind: "dark",
    colors: {
      background: "#282828", foreground: "#ebdbb2", cursor: "#ebdbb2", selectionBackground: "#504945",
      ...ansi(["#282828", "#cc241d", "#98971a", "#d79921", "#458588", "#b16286", "#689d6a", "#a89984"],
        ["#928374", "#fb4934", "#b8bb26", "#fabd2f", "#83a598", "#d3869b", "#8ec07c", "#ebdbb2"]),
    },
  },
  {
    id: "one-dark", label: "One Dark", kind: "dark",
    colors: {
      background: "#282c34", foreground: "#abb2bf", cursor: "#528bff", selectionBackground: "#3e4451",
      ...ansi(["#282c34", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#abb2bf"],
        ["#5c6370", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#ffffff"]),
    },
  },
  {
    id: "monokai", label: "Monokai", kind: "dark",
    colors: {
      background: "#272822", foreground: "#f8f8f2", cursor: "#f8f8f0", selectionBackground: "#49483e",
      ...ansi(["#272822", "#f92672", "#a6e22e", "#f4bf75", "#66d9ef", "#ae81ff", "#a1efe4", "#f8f8f2"],
        ["#75715e", "#f92672", "#a6e22e", "#f4bf75", "#66d9ef", "#ae81ff", "#a1efe4", "#f9f8f5"]),
    },
  },
  {
    id: "solarized-dark", label: "Solarized (escuro)", kind: "dark",
    colors: {
      background: "#002b36", foreground: "#93a1a1", cursor: "#93a1a1", selectionBackground: "#073642",
      ...ansi(["#073642", "#dc322f", "#859900", "#b58900", "#268bd2", "#d33682", "#2aa198", "#eee8d5"],
        ["#586e75", "#cb4b16", "#586e75", "#657b83", "#839496", "#6c71c4", "#93a1a1", "#fdf6e3"]),
    },
  },
  {
    id: "solarized-light", label: "Solarized (claro)", kind: "light",
    colors: {
      background: "#fdf6e3", foreground: "#586e75", cursor: "#586e75", selectionBackground: "#eee8d5",
      ...ansi(["#073642", "#dc322f", "#859900", "#b58900", "#268bd2", "#d33682", "#2aa198", "#eee8d5"],
        ["#586e75", "#cb4b16", "#586e75", "#657b83", "#839496", "#6c71c4", "#93a1a1", "#fdf6e3"]),
    },
  },
  {
    id: "github-light", label: "GitHub (claro)", kind: "light",
    colors: {
      background: "#ffffff", foreground: "#24292f", cursor: "#0969da", selectionBackground: "#b6d6ff",
      ...ansi(["#24292f", "#cf222e", "#116329", "#4d2d00", "#0969da", "#8250df", "#1b7c83", "#6e7781"],
        ["#57606a", "#a40e26", "#1a7f37", "#633c01", "#218bff", "#a475f9", "#3192aa", "#8c959f"]),
    },
  },
];

/** Esquemas vindos de temas externos (id `ext:<nome>`), registrados ao abrir o app e ao importar. */
let extra: TerminalScheme[] = [];
const EXT_SCHEME_ID = /^ext:[a-z0-9][a-z0-9-]{0,63}$/;

export function setExternalSchemes(list: readonly TerminalScheme[]): void {
  extra = list.filter((s) => EXT_SCHEME_ID.test(s.id));
}

/** Embutidos e externos, nessa ordem. */
export const allSchemes = (): TerminalScheme[] => [...SCHEMES, ...extra];
export const externalSchemes = (): readonly TerminalScheme[] => extra;

/** O id pode ser guardado como esquema do terminal (embutido, `auto` ou `ext:` bem formado, mesmo antes de carregar)? */
export const isSchemeId = (v: unknown): v is string =>
  v === "auto" || (typeof v === "string" && (SCHEMES.some((s) => s.id === v) || EXT_SCHEME_ID.test(v)));

/** Esquema padrão de cada tema da interface. */
export const DEFAULT_SCHEME = { dark: "sshr-dark", light: "sshr-light" } as const;

/** "auto" (ou um id desconhecido, de uma versão futura) usa o esquema padrão do tema atual. */
export function resolveScheme(id: string, theme: "dark" | "light"): TerminalScheme {
  const all = allSchemes();
  return (id !== "auto" ? all.find((s) => s.id === id) : undefined) ?? all.find((s) => s.id === DEFAULT_SCHEME[theme])!;
}

const lum = (hex: string): number => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};

/** Razão de contraste WCAG entre duas cores `#rrggbb` (1 a 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
