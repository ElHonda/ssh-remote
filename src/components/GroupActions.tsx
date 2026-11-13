import { useEffect, useState } from "react";
import type { IDockviewHeaderActionsProps } from "dockview";
import { Icon } from "./Icon";
import { useDockActions } from "../lib/dock-actions-context";
import { shortcutKeys } from "../lib/shortcuts";
import { useBroadcastMembers } from "../lib/use-broadcast";

/** Botões no canto do cabeçalho de cada grupo de abas: duplicar a sessão e flutuar/encaixar o grupo. */
export function GroupActions({ api, containerApi, group, activePanel }: IDockviewHeaderActionsProps) {
  const { duplicateSession, openBroadcast, openSnippets, notify, popoutOpened } = useDockActions();
  const live = useBroadcastMembers().length > 0;
  const [floating, setFloating] = useState(api.location.type === "floating");
  const [popped, setPopped] = useState(api.location.type === "popout");
  useEffect(() => {
    setFloating(api.location.type === "floating");
    setPopped(api.location.type === "popout");
    const d = api.onDidLocationChange((e) => { setFloating(e.location.type === "floating"); setPopped(e.location.type === "popout"); });
    return () => d.dispose();
  }, [api]);

  const connId = (activePanel?.params as { connId?: string } | undefined)?.connId;

  /** Janela separada do sistema (experimental): o grupo sai da janela principal, dá para levar a outro monitor. */
  const togglePopout = async () => {
    if (popped) {
      // Devolver = fechar a janela separada: o dockview traz o grupo de volta para a janela principal.
      api.getWindow().close();
      return;
    }
    // Só a aba ativa vai para a janela separada (as outras ficam onde estão).
    // O identificador no endereço deixa o app fechar de verdade esta janela do sistema depois (ver `close_popout`).
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const ok = await containerApi.addPopoutGroup(activePanel ?? group, {
      popoutUrl: `/popout.html?w=${id}`,
      position: { left: window.screenX + 80, top: window.screenY + 80, width: 900, height: 600 },
      onDidOpen: ({ window: w }) => popoutOpened(w, id),
    });
    if (!ok) notify("Não foi possível abrir a janela separada", "error");
  };

  const toggleFloat = () => {
    if (floating) {
      // Volta para a grade: ao lado do primeiro grupo encaixado (ou sozinho, se não houver nenhum).
      const target = containerApi.groups.find((g) => g.api.location.type === "grid" && g.id !== group.id);
      group.api.moveTo(target ? { group: target, position: "right" } : {});
    } else {
      // Só a aba ativa vira painel flutuante (as outras ficam onde estão).
      containerApi.addFloatingGroup(activePanel ?? group, { width: 640, height: 400 });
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
      <button
        type="button" aria-label={popped ? "Devolver à janela principal" : "Abrir em janela separada"}
        title={popped ? "Devolver à janela principal (fecha esta janela)" : "Abrir esta aba em janela separada (experimental): dá para levar a outro monitor"}
        onClick={() => void togglePopout()}
      >
        <Icon name="popout" size={14} />
      </button>
      <button type="button" title={floating ? "Encaixar na grade" : "Destacar como painel flutuante (só a aba ativa)"} onClick={toggleFloat}>
        <Icon name={floating ? "dock" : "float"} size={14} />
      </button>
    </div>
  );
}
