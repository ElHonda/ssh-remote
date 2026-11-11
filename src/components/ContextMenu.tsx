import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ColorSwatches } from "./ColorSwatches";

export interface MenuAction {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** Linha com a paleta de cores; escolher uma cor fecha o menu. */
export interface MenuColors {
  kind: "colors";
  value: string | null | undefined;
  onPick: (id: string | null) => void;
}

export type MenuItem = MenuAction | MenuColors;

const isColors = (i: MenuItem): i is MenuColors => "kind" in i && i.kind === "colors";

interface Props {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
}

/** Menu de contexto genérico: abre no ponteiro, fica dentro da janela e fecha com Esc, clique fora ou rolagem. */
export function ContextMenu({ x, y, items, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(4, Math.min(x, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - height - 4)),
    });
  }, [x, y, items.length]);

  useEffect(() => {
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); }
    };
    // Captura: o clique fora fecha antes de qualquer outro tratamento (inclusive de outra aba).
    document.addEventListener("mousedown", away, true);
    document.addEventListener("contextmenu", away, true);
    document.addEventListener("keydown", key, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("wheel", onClose, true);
    return () => {
      document.removeEventListener("mousedown", away, true);
      document.removeEventListener("contextmenu", away, true);
      document.removeEventListener("keydown", key, true);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("wheel", onClose, true);
    };
  }, [onClose]);

  return (
    <div ref={ref} className="ctx-menu" role="menu" style={pos} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        isColors(it) ? (
          <div key={`colors-${i}`} className="ctx-colors">
            <span>Cor</span>
            <ColorSwatches value={it.value} onPick={(id) => { onClose(); it.onPick(id); }} />
          </div>
        ) : (
          <button
            key={it.label} role="menuitem" type="button" disabled={it.disabled}
            className={it.danger ? "danger" : ""}
            onClick={() => { onClose(); it.onSelect(); }}
          >
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}
