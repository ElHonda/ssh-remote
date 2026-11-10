import { useEffect, useRef, useState } from "react";
import { useHelp } from "../lib/help-context";
import { Icon } from "./Icon";

/** Menu “Ajuda” da barra lateral: manual, dúvidas frequentes e sobre. */
export function HelpMenu() {
  const [open, setOpen] = useState(false);
  const help = useHelp();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const pick = (fn: () => void) => () => { setOpen(false); fn(); };

  return (
    <div className="help-menu" ref={box}>
      <button
        className="help-btn" aria-label="Ajuda" aria-haspopup="menu" aria-expanded={open} title="Ajuda (F1)"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="help" size={15} />
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="Ajuda">
          <button role="menuitem" onClick={pick(() => help.openManual())}>
            <Icon name="book" size={14} /> Manual do usuário <kbd>F1</kbd>
          </button>
          <button role="menuitem" onClick={pick(() => help.openManual({ chapterId: "duvidas" }))}>
            <Icon name="help" size={14} /> Dúvidas frequentes
          </button>
          <hr />
          <button role="menuitem" onClick={pick(() => help.openAbout())}>
            <Icon name="info" size={14} /> Sobre o SSH Remote
          </button>
        </div>
      )}
    </div>
  );
}
