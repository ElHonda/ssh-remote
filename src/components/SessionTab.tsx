import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { IDockviewPanelHeaderProps } from "dockview";
import { Icon } from "./Icon";
import { useDockActions } from "../lib/dock-actions-context";
import { useBroadcastMembers } from "../lib/use-broadcast";
import { Icon as TabIcon } from "./Icon";
import { renamingTab, startTabRename, subscribeTabRename } from "../lib/tab-rename";

/**
 * Aba de sessão: título + ×. Botão do meio fecha, botão direito abre o menu (renomear, duplicar,
 * fechar) e o fechamento passa pela confirmação das sessões ativas. **Duplo clique** no título (ou F2, ou
 * «Renomear» no menu) edita o nome ali mesmo: Enter confirma, Esc cancela, sair do campo confirma.
 */
export function SessionTab({ api, params }: IDockviewPanelHeaderProps) {
  const { closeTab, openTabMenu, colorOf, renameTab } = useDockActions();
  const renaming = useSyncExternalStore(subscribeTabRename, renamingTab) === api.id;
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useEffect(() => {
    if (!renaming) return;
    finished.current = false;
    setDraft(api.title ?? "");
    requestAnimationFrame(() => { input.current?.focus(); input.current?.select(); });
  }, [renaming, api]);
  const finish = (commit: boolean) => {
    if (finished.current) return;
    finished.current = true;
    startTabRename(null);
    if (commit) renameTab(api.id, draft);
  };
  const transmitting = useBroadcastMembers().includes(api.id);
  const color = colorOf((params as { connId?: string } | undefined)?.connId ?? "");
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
        openTabMenu(api.id, e.clientX, e.clientY, e.currentTarget.ownerDocument);
      }}
    >
      {transmitting && <span className="tab-bcast" title="Em transmissão: o que você digita aqui vai para as outras sessões marcadas"><TabIcon name="broadcast" size={12} /></span>}
      {color && <span className="tab-dot" aria-hidden="true" style={{ ["--tab-color" as string]: color }} />}
      {renaming ? (
        <input
          ref={input} className="tab-rename" aria-label="Nome da aba" value={draft} maxLength={80} spellCheck={false}
          title="Enter confirma, Esc cancela; em branco volta ao nome da conexão"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation(); // Espaço, setas e Delete são do campo, não do dockview nem dos atalhos
            if (e.key === "Enter") { e.preventDefault(); finish(true); }
            else if (e.key === "Escape") { e.preventDefault(); finish(false); }
          }}
          onBlur={() => finish(true)}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          draggable={false}
        />
      ) : (
        <span className="dv-default-tab-content" title={title} onDoubleClick={(e) => { e.preventDefault(); startTabRename(api.id); }}>{title}</span>
      )}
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
