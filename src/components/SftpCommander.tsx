import { useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview";
import { api, type CopyProgress } from "../lib/api";
import { useConnectionList } from "../lib/connections-context";
import { errorText } from "../lib/sftp-open";
import { isExistsError, formatSize } from "../lib/sftp";
import { ConflictDialog } from "./ConflictDialog";
import { FilePane, type PaneHandle } from "./FilePane";
import { Icon } from "./Icon";
import { FilesViewSwitch } from "./FilesViewSwitch";
import type { FilesMode } from "../lib/files-view";

export interface CommanderParams {
  connId?: string;
  /** "local" ou o id de uma conexão. */
  left?: string;
  right?: string;
}

type Side = "left" | "right";

interface Transfer {
  id: string;
  name: string;
  route: string;
  progress: CopyProgress | null;
  status: "running" | "done" | "error" | "cancelled";
  message?: string;
}

/**
 * Visão em dois painéis (como o WinSCP): cada lado é este computador ou uma conexão, e a seleção de um
 * lado é copiada para o outro (botão, F5 ou arrastando). Também copia de um servidor para outro.
 * Tudo por ação sua; o aplicativo não executa comandos nos servidores.
 */
export function SftpCommander({ params, api: panel, mode, onMode }: IDockviewPanelProps<CommanderParams> & { mode: FilesMode; onMode: (m: FilesMode) => void }) {
  const connections = useConnectionList();
  const [sources, setSources] = useState<Record<Side, string>>({ left: params.left ?? "local", right: params.right ?? params.connId ?? "local" });
  const [active, setActive] = useState<Side>("right");
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [conflict, setConflict] = useState<{ name: string; where: string; resolve: (c: "overwrite" | "skip" | null) => void } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const left = useRef<PaneHandle>(null);
  const right = useRef<PaneHandle>(null);
  const handles: Record<Side, React.RefObject<PaneHandle>> = { left, right };

  const label = (src: string) => (src === "local" ? "Este computador" : connections.find((c) => c.id === src)?.name ?? src);

  const setSource = (side: Side, src: string) => {
    setSources((s) => {
      const next = { ...s, [side]: src };
      // A conexão da aba acompanha o lado direito (é a que a visão em lista abre ao voltar), quando ele é um servidor.
      const conn = next.right !== "local" ? next.right : next.left !== "local" ? next.left : params.connId;
      panel.updateParameters({ ...params, ...next, connId: conn });
      return next;
    });
  };

  const patch = (id: string, p: Partial<Transfer>) => setTransfers((t) => t.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const copy = async (from: Side) => {
    const to: Side = from === "left" ? "right" : "left";
    const src = handles[from].current;
    const dst = handles[to].current;
    setNotice(null);
    if (!src?.epId() || !dst?.epId()) { setNotice("Os dois lados precisam estar conectados."); return; }
    const items = src.selection();
    if (items.length === 0) { setNotice(`Selecione o que copiar no painel ${from === "left" ? "esquerdo" : "direito"}.`); return; }
    const srcEp = src.epId()!, dstEp = dst.epId()!, srcDir = src.cwd(), dstDir = dst.cwd();
    if (dstDir === "") { setNotice("Abra uma pasta no destino (não a lista de unidades)."); return; }
    const route = `${label(sources[from])} → ${label(sources[to])}`;
    for (const item of items) {
      const id = `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setTransfers((t) => [...t, { id, name: item.name, route, progress: null, status: "running" }]);
      let existing: "fail" | "overwrite" | "skip" = "fail";
      for (;;) {
        try {
          const r = await api.fsCopy(srcEp, srcDir, item.name, dstEp, dstDir, existing, id, (p) => patch(id, { progress: p }));
          patch(id, { status: "done", message: r.skipped ? `${r.files} copiado(s), ${r.skipped} já existia(m)` : `${r.files} arquivo(s), ${formatSize(r.bytes)}` });
          break;
        } catch (e) {
          const message = errorText(e);
          if (existing === "fail" && isExistsError(message)) {
            const choice = await new Promise<"overwrite" | "skip" | null>((resolve) => setConflict({ name: item.name, where: label(sources[to]), resolve }));
            setConflict(null);
            if (choice) { existing = choice; continue; }
            patch(id, { status: "cancelled", message: "Não copiado" });
            break;
          }
          patch(id, message === "cancelado" ? { status: "cancelled", message: "Cancelado" } : { status: "error", message });
          break;
        }
      }
    }
    dst.refresh();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === "F5") { e.preventDefault(); void copy(active); }
  };

  const running = transfers.some((t) => t.status === "running");

  return (
    <div className="sftp commander" onKeyDown={onKeyDown}>
      <div className="commander-bar">
        <FilesViewSwitch mode={mode} onChange={onMode} />
        <button type="button" onClick={() => void copy("left")} title="Copiar a seleção do painel esquerdo para o direito"><Icon name="files" size={14} /> <span>Copiar para a direita</span> →</button>
        <button type="button" onClick={() => void copy("right")} title="Copiar a seleção do painel direito para o esquerdo">← <span>Copiar para a esquerda</span></button>
        <span className="hint commander-hint">F5 copia do painel ativo · arraste de um lado para o outro · Delete apaga · F2 renomeia · F7 nova pasta</span>
      </div>
      {notice && <p className="error sftp-error" role="alert">{notice}</p>}
      <div className="commander-panes">
        {(["left", "right"] as const).map((side) => (
          <FilePane
            key={side} ref={handles[side]} side={side} source={sources[side]} onSource={(s) => setSource(side, s)}
            active={active === side} onActivate={() => setActive(side)}
            onCopy={(from) => void copy(from)} onDropFrom={(from) => void copy(from)}
          />
        ))}
      </div>
      {transfers.length > 0 && (
        <div className="sftp-transfers" aria-label="Transferências">
          <div className="sftp-transfers-head">
            <span>Transferências{running ? "…" : ""}</span>
            <button type="button" onClick={() => setTransfers((t) => t.filter((x) => x.status === "running"))}>Limpar concluídas</button>
          </div>
          {transfers.map((t) => {
            const p = t.progress;
            return (
              <div key={t.id} className={`sftp-transfer commander-transfer ${t.status}`} data-status={t.status}>
                <Icon name="download" size={13} />
                <span className="sftp-tname" title={`${t.route}: ${t.name}`}>{t.name} <small>{t.route}</small></span>
                <progress value={p && p.total ? p.done : undefined} max={p?.total || 1} aria-label={`Progresso de ${t.name}`} />
                <span className="sftp-tinfo">
                  {t.status === "running"
                    ? p ? `${formatSize(p.done)} / ${formatSize(p.total)}${p.files_total > 1 ? ` · ${p.files_done}/${p.files_total} arquivos` : ""}${p.current ? ` · ${p.current}` : ""}` : "Preparando…"
                    : t.status === "done" ? `Concluído (${t.message})` : t.message ?? ""}
                </span>
                {t.status === "running" && <button type="button" aria-label={`Cancelar ${t.name}`} title="Cancelar" onClick={() => void api.sftpCancel(t.id)}><Icon name="x" size={12} /></button>}
              </div>
            );
          })}
        </div>
      )}
      {conflict && <ConflictDialog name={conflict.name} where={conflict.where} onChoose={conflict.resolve} />}
    </div>
  );
}
