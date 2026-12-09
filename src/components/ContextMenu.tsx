import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ColorSwatches } from "./ColorSwatches";

export interface MenuAction {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  /** Dica ao passar o mouse (útil para explicar por que está desabilitado). */
  title?: string;
}

/** Linha com a paleta de cores; escolher uma cor fecha o menu. */
export interface MenuColors {
  kind: "colors";
  value: string | null | undefined;
  onPick: (id: string | null) => void;
}

/** Linha com uma escolha única entre poucas opções (ex.: o mouse desta conexão); escolher fecha o menu. */
export interface MenuChoices {
  kind: "choices";
  label: string;
  value: string;
  options: { id: string; label: string; title?: string }[];
  onPick: (id: string) => void;
}

export type MenuItem = MenuAction | MenuColors | MenuChoices;

const isColors = (i: MenuItem): i is MenuColors => "kind" in i && i.kind === "colors";
const isChoices = (i: MenuItem): i is MenuChoices => "kind" in i && i.kind === "choices";

interface Props {
  x: number;
  y: number;
  items: MenuItem[];
  onClose: () => void;
  /** Documento onde o clique aconteceu (uma janela separada tem o seu). O menu aparece nele. */
  doc?: Document;
}

/** Menu de contexto genérico: abre no ponteiro, fica dentro da janela e fecha com Esc, clique fora ou rolagem. */
export function ContextMenu({ x, y, items, onClose, doc = document }: Props) {
  const win = doc.defaultView ?? window;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setPos({
      left: Math.max(4, Math.min(x, win.innerWidth - width - 4)),
      top: Math.max(4, Math.min(y, win.innerHeight - height - 4)),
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
    doc.addEventListener("mousedown", away, true);
    doc.addEventListener("contextmenu", away, true);
    doc.addEventListener("keydown", key, true);
    win.addEventListener("blur", onClose);
    win.addEventListener("wheel", onClose, true);
    return () => {
      doc.removeEventListener("mousedown", away, true);
      doc.removeEventListener("contextmenu", away, true);
      doc.removeEventListener("keydown", key, true);
      win.removeEventListener("blur", onClose);
      win.removeEventListener("wheel", onClose, true);
    };
  }, [onClose, doc, win]);

  return createPortal(
    <div ref={ref} className="ctx-menu" role="menu" style={pos} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        isChoices(it) ? (
          <div key={`choices-${i}`} className="ctx-choices">
            <span>{it.label}</span>
            <div role="radiogroup" aria-label={it.label}>
              {it.options.map((o) => (
                <button
                  key={o.id} type="button" role="radio" aria-checked={it.value === o.id} title={o.title ?? o.label}
                  className={it.value === o.id ? "on" : ""} onClick={() => { onClose(); it.onPick(o.id); }}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        ) : isColors(it) ? (
          <div key={`colors-${i}`} className="ctx-colors">
            <span>Cor</span>
            <ColorSwatches value={it.value} onPick={(id) => { onClose(); it.onPick(id); }} />
          </div>
        ) : (
          <button
            key={it.label} role="menuitem" type="button" disabled={it.disabled} title={it.title}
            className={it.danger ? "danger" : ""}
            onClick={() => { onClose(); it.onSelect(); }}
          >
            {it.label}
          </button>
        ),
      )}
    </div>,
    doc.body,
  );
}
