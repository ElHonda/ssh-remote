import { useEffect, useState } from "react";
import type { IDockviewHeaderActionsProps } from "dockview";
import { Icon } from "./Icon";
import { useDockActions } from "../lib/dock-actions-context";
import { shortcutKeys } from "../lib/shortcuts";
import { useBroadcastMembers } from "../lib/use-broadcast";

/** Botões no canto do cabeçalho de cada grupo de abas: duplicar a sessão e flutuar/encaixar o grupo. */
export function GroupActions({ api, containerApi, group, activePanel }: IDockviewHeaderActionsProps) {
  const { duplicateSession, openBroadcast, openSnippets } = useDockActions();
  const live = useBroadcastMembers().length > 0;
  const [floating, setFloating] = useState(api.location.type === "floating");
  useEffect(() => {
    setFloating(api.location.type === "floating");
    const d = api.onDidLocationChange((e) => setFloating(e.location.type === "floating"));
    return () => d.dispose();
  }, [api]);

  const connId = (activePanel?.params as { connId?: string } | undefined)?.connId;

  const toggleFloat = () => {
    if (floating) {
      // Volta para a grade: ao lado do primeiro grupo encaixado (ou sozinho, se não houver nenhum).
      const target = containerApi.groups.find((g) => g.api.location.type === "grid" && g.id !== group.id);
      group.api.moveTo(target ? { group: target, position: "right" } : {});
    } else {
      containerApi.addFloatingGroup(group, { width: 640, height: 400 });
    }
  };

  return (
    <div className="group-actions">
      {connId && (
        <button type="button" title={`Duplicar sessão (nova aba no mesmo host) — ${shortcutKeys("duplicate")}`} onClick={() => duplicateSession(connId, group.id)}>
          <Icon name="copy" size={14} />
        </button>
      )}
      <button type="button" aria-label="Snippets" title={`Snippets: comandos salvos — ${shortcutKeys("snippets")}`} onClick={openSnippets}>
        <Icon name="bolt" size={14} />
      </button>
      <button
        type="button" className={live ? "bcast-on" : ""} aria-label="Transmitir digitação" aria-pressed={live}
        title={`Transmitir a digitação para várias sessões — ${shortcutKeys("broadcast")}`} onClick={openBroadcast}
      >
        <Icon name="broadcast" size={14} />
      </button>
      <button type="button" title={floating ? "Encaixar na grade" : "Destacar como painel flutuante"} onClick={toggleFloat}>
        <Icon name={floating ? "dock" : "float"} size={14} />
      </button>
    </div>
  );
}
