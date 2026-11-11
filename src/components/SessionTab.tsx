import { useEffect, useState } from "react";
import type { IDockviewPanelHeaderProps } from "dockview";
import { Icon } from "./Icon";
import { useDockActions } from "../lib/dock-actions-context";

/**
 * Aba de sessão: título + ×. Botão do meio fecha, botão direito abre o menu (renomear, duplicar,
 * fechar) e o fechamento passa pela confirmação das sessões ativas.
 */
export function SessionTab({ api }: IDockviewPanelHeaderProps) {
  const { closeTab, openTabMenu } = useDockActions();
  const [title, setTitle] = useState(api.title ?? "");
  useEffect(() => {
    setTitle(api.title ?? "");
    const d = api.onDidTitleChange((e) => setTitle(e.title));
    return () => d.dispose();
  }, [api]);

  return (
    <div
      className="dv-default-tab"
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }} // sem o autoscroll do botão do meio
      onAuxClick={(e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        closeTab(api.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        openTabMenu(api.id, e.clientX, e.clientY);
      }}
    >
      <span className="dv-default-tab-content" title={title}>{title}</span>
      <div
        className="dv-default-tab-action" role="button" aria-label={`Fechar ${title}`} title="Fechar"
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => { e.preventDefault(); closeTab(api.id); }}
      >
        <Icon name="x" size={12} />
      </div>
    </div>
  );
}
