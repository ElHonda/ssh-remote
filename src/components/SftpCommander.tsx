import { useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview";
import { api, type CopyProgress } from "../lib/api";
import { useConnectionList } from "../lib/connections-context";
import { errorText } from "../lib/sftp-open";
import { isExistsError, formatSize } from "../lib/sftp";
import { ConflictDialog } from "./ConflictDialog";
import { SyncFoldersDialog } from "./SyncFoldersDialog";
import { joinRel, planSync, type SyncPlan } from "../lib/folder-sync";
import { pathOps } from "../lib/file-paths";
import { useConfirm } from "../lib/confirm-context";
import { FilePane, type PaneHandle } from "./FilePane";
import { Icon } from "./Icon";
import { FilesViewSwitch } from "./FilesViewSwitch";
import type { FilesMode } from "../lib/files-view";

export interface CommanderParams {
  connId?: string;
  /** "local" ou o id de uma conexão. */
  left?: string;
  right?: string;
  /** Pasta remota em que abrir (da pasta atual do terminal). */
  path?: string;
}

type Side = "left" | "right";

interface Transfer {
  id: string;
  name: string;
  route: string;
  progress: CopyProgress | null;
  status: "running" | "done" | "error" | "cancelled";
  message?: string;
  /** Cancelar próprio (sincronização de pastas, que faz várias cópias); sem ele cancela a cópia `id`. */
  cancel?: () => void;
}

/**
 * Visão em dois painéis (como o WinSCP): cada lado é este computador ou uma conexão, e a seleção de um
 * lado é copiada para o outro (botão, F5 ou arrastando). Também copia de um servidor para outro.
 * Tudo por ação sua; o aplicativo não executa comandos nos servidores.
 */
export function SftpCommander({ params, api: panel, mode, onMode }: IDockviewPanelProps<CommanderParams> & { mode: FilesMode; onMode: (m: FilesMode) => void }) {
  const connections = useConnectionList();
  const confirm = useConfirm();
  const [sources, setSources] = useState<Record<Side, string>>({ left: params.left ?? "local", right: params.right ?? params.connId ?? "local" });
  const [active, setActive] = useState<Side>("right");
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [conflict, setConflict] = useState<{ name: string; where: string; moving: boolean; resolve: (c: "overwrite" | "skip" | null) => void } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sync, setSync] = useState<{ from: Side; plan: SyncPlan | null; error: string | null; fromDir: string; toDir: string } | null>(null);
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

  const copy = (from: Side) => transfer(from, false);
  const move = (from: Side) => transfer(from, true);

  /** Copia (F5) ou move (F6) a seleção de `from` para o outro lado. Mover na mesma origem é só renomear de pasta; entre origens copia e, se tudo foi copiado, apaga o original. */
  const transfer = async (from: Side, moving: boolean) => {
    const to: Side = from === "left" ? "right" : "left";
    const src = handles[from].current;
    const dst = handles[to].current;
    setNotice(null);
    if (!src?.epId() || !dst?.epId()) { setNotice("Os dois lados precisam estar conectados."); return; }
    const items = src.selection();
    if (items.length === 0) { setNotice(`Selecione o que ${moving ? "mover" : "copiar"} no painel ${from === "left" ? "esquerdo" : "direito"}.`); return; }
    const srcEp = src.epId()!, dstEp = dst.epId()!, srcDir = src.cwd(), dstDir = dst.cwd();
    if (dstDir === "") { setNotice("Abra uma pasta no destino (não a lista de unidades)."); return; }
    const route = `${label(sources[from])} → ${label(sources[to])}`;
    const sameOrigin = sources[from] === sources[to];
    if (moving && sameOrigin && srcDir === dstDir) { setNotice("Origem e destino são a mesma pasta."); return; }
    if (moving && !sameOrigin) {
      const ok = (await confirm({
        tone: "danger", title: items.length === 1 ? "Mover o item?" : `Mover ${items.length} itens?`,
        message: <><b>{items.map((i) => i.name).join(", ")}</b> será copiado de <b>{label(sources[from])}</b> para <b>{label(sources[to])}</b> e, <b>só depois de copiado por inteiro</b>, apagado da origem. Isso não pode ser desfeito.</>,
        confirmLabel: "Mover",
      })).ok;
      if (!ok) return;
    }
    for (const item of items) {
      if (moving && sameOrigin) {
        // Mesmo servidor (ou mesmo computador): é só mudar de pasta, sem copiar nada.
        const id = `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        setTransfers((t) => [...t, { id, name: item.name, route, progress: null, status: "running" }]);
        let overwrite = false;
        for (;;) {
          try {
            await api.fsMove(srcEp, srcDir, item.name, dstDir, overwrite);
            patch(id, { status: "done", message: "movido" });
            break;
          } catch (e) {
            const message = errorText(e);
            if (!overwrite && isExistsError(message)) {
              const choice = await new Promise<"overwrite" | "skip" | null>((resolve) => setConflict({ name: item.name, where: label(sources[to]), moving: true, resolve }));
              setConflict(null);
              if (choice === "overwrite") { overwrite = true; continue; }
              patch(id, { status: "cancelled", message: "Não movido" });
              break;
            }
            patch(id, { status: "error", message });
            break;
          }
        }
        continue;
      }
      const id = `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setTransfers((t) => [...t, { id, name: item.name, route, progress: null, status: "running" }]);
      let existing: "fail" | "overwrite" | "skip" = "fail";
      for (;;) {
        try {
          const r = await api.fsCopy(srcEp, srcDir, item.name, dstEp, dstDir, existing, id, (p) => patch(id, { progress: p }));
          if (moving && r.skipped === 0) {
            // Tudo foi copiado: agora sim apaga o original (se não, o original fica: nada se perde).
            await api.fsRemove(srcEp, srcDir, item.name, item.kind === "dir" && !item.symlink);
            patch(id, { status: "done", message: `movido: ${r.files} arquivo(s), ${formatSize(r.bytes)}` });
          } else {
            patch(id, { status: "done", message: r.skipped ? `${r.files} copiado(s), ${r.skipped} já existia(m)${moving ? "; o original foi mantido" : ""}` : `${r.files} arquivo(s), ${formatSize(r.bytes)}` });
          }
          break;
        } catch (e) {
          const message = errorText(e);
          if (existing === "fail" && isExistsError(message)) {
            const choice = await new Promise<"overwrite" | "skip" | null>((resolve) => setConflict({ name: item.name, where: label(sources[to]), moving, resolve }));
            setConflict(null);
            if (choice) { existing = choice; continue; }
            patch(id, { status: "cancelled", message: moving ? "Não movido" : "Não copiado" });
            break;
          }
          patch(id, message === "cancelado" ? { status: "cancelled", message: "Cancelado" } : { status: "error", message });
          break;
        }
      }
    }
    dst.refresh();
    if (moving) src.refresh();
  };

  const sideOps = (side: Side) => pathOps(sources[side] === "local" ? "local" : "remote");

  /** Compara a pasta aberta de `from` com a do outro lado e mostra o que seria copiado (nada é copiado ainda). */
  const startSync = async (from: Side) => {
    const to: Side = from === "left" ? "right" : "left";
    const src = handles[from].current, dst = handles[to].current;
    setNotice(null);
    if (!src?.epId() || !dst?.epId()) { setNotice("Os dois lados precisam estar conectados."); return; }
    const [srcDir, dstDir] = [src.cwd(), dst.cwd()];
    if (srcDir === "" || dstDir === "") { setNotice("Abra uma pasta nos dois lados (não a lista de unidades)."); return; }
    setSync({ from, plan: null, error: null, fromDir: srcDir, toDir: dstDir });
    try {
      const mk = (side: Side, ep: string, root: string) => ({ root, join: sideOps(side).join, list: (dir: string) => api.fsList(ep, dir) });
      const plan = await planSync(mk(from, src.epId()!, srcDir), mk(to, dst.epId()!, dstDir));
      setSync((s) => (s ? { ...s, plan } : s));
    } catch (e) {
      setSync((s) => (s ? { ...s, error: errorText(e) } : s));
    }
  };

  /** Copia o que a prévia mostrou: cria as pastas que faltam e copia cada arquivo (substituindo o desatualizado). */
  const runSync = async () => {
    const cur = sync;
    if (!cur?.plan) return;
    const from = cur.from, to: Side = from === "left" ? "right" : "left";
    const src = handles[from].current, dst = handles[to].current;
    setSync(null);
    if (!src?.epId() || !dst?.epId()) { setNotice("Os dois lados precisam estar conectados."); return; }
    const [srcEp, dstEp] = [src.epId()!, dst.epId()!];
    const [so, dop] = [sideOps(from), sideOps(to)];
    const plan = cur.plan;
    const id = `s-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const route = `${label(sources[from])} → ${label(sources[to])}`;
    let cancelled = false;
    let currentId = "";
    setTransfers((t) => [...t, {
      id, name: "Sincronização de pastas", route, progress: { done: 0, total: plan.bytes, files_done: 0, files_total: plan.items.length, current: "" }, status: "running",
      cancel: () => { cancelled = true; if (currentId) void api.sftpCancel(currentId); },
    }]);
    let doneBytes = 0, doneFiles = 0, failed = 0;
    try {
      for (const rel of plan.mkdirs) {
        const parts = rel.split("/");
        const name = parts.pop() as string;
        try { await api.fsMkdir(dstEp, joinRel(dop.join, cur.toDir, parts.join("/")), name); } catch (e) { if (!isExistsError(errorText(e))) throw e; }
      }
      for (const item of plan.items) {
        if (cancelled) break;
        currentId = `${id}-${doneFiles + failed}`;
        const shown = `${item.rel ? `${item.rel}/` : ""}${item.name}`;
        patch(id, { progress: { done: doneBytes, total: plan.bytes, files_done: doneFiles, files_total: plan.items.length, current: shown } });
        try {
          await api.fsCopy(srcEp, joinRel(so.join, cur.fromDir, item.rel), item.name, dstEp, joinRel(dop.join, cur.toDir, item.rel), "overwrite", currentId, () => undefined);
          doneFiles++; doneBytes += item.size;
        } catch (e) {
          if (errorText(e) === "cancelado") { cancelled = true; break; }
          failed++;
        }
      }
      patch(id, cancelled
        ? { status: "cancelled", message: `Cancelado (${doneFiles} copiado(s))` }
        : failed > 0
          ? { status: "error", message: `${doneFiles} copiado(s); ${failed} falharam` }
          : { status: "done", message: `${doneFiles} arquivo(s), ${formatSize(doneBytes)}` });
    } catch (e) {
      patch(id, { status: "error", message: errorText(e) });
    }
    dst.refresh();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (e.key === "F5") { e.preventDefault(); void copy(active); }
    else if (e.key === "F6") { e.preventDefault(); void move(active); }
  };

  const running = transfers.some((t) => t.status === "running");

  return (
    <div className="sftp commander" onKeyDown={onKeyDown}>
      <div className="commander-bar">
        <FilesViewSwitch mode={mode} onChange={onMode} simpleDisabled={connections.find((c) => c.id === params.connId)?.protocol === "wsl"} />
        <button type="button" onClick={() => void copy("left")} title="Copiar a seleção do painel esquerdo para o direito"><Icon name="files" size={14} /> <span>Copiar para a direita</span> →</button>
        <button type="button" onClick={() => void copy("right")} title="Copiar a seleção do painel direito para o esquerdo">← <span>Copiar para a esquerda</span></button>
        <button type="button" onClick={() => void startSync("left")} title="Comparar a pasta do painel esquerdo com a do direito e copiar o que falta ou está desatualizado (sem apagar nada)"><span>Sincronizar →</span></button>
        <button type="button" onClick={() => void startSync("right")} title="Comparar a pasta do painel direito com a do esquerdo e copiar o que falta ou está desatualizado (sem apagar nada)">← <span>Sincronizar</span></button>
        <button type="button" onClick={() => void move("left")} title="Mover a seleção do painel esquerdo para o direito (F6)"><span>Mover para a direita</span> →</button>
        <button type="button" onClick={() => void move("right")} title="Mover a seleção do painel direito para o esquerdo (F6)">← <span>Mover para a esquerda</span></button>
        <span className="hint commander-hint">F5 copia e F6 move, do painel ativo · arraste de um lado para o outro · Delete apaga · F2 renomeia · F7 nova pasta</span>
      </div>
      {notice && <p className="error sftp-error" role="alert">{notice}</p>}
      <div className="commander-panes">
        {(["left", "right"] as const).map((side) => (
          <FilePane
            key={side} ref={handles[side]} side={side} source={sources[side]} onSource={(s) => setSource(side, s)}
            active={active === side} onActivate={() => setActive(side)}
            onCopy={(from) => void copy(from)} onMove={(from) => void move(from)} initialPath={side === "right" ? params.path : undefined} onDropFrom={(from) => void copy(from)}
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
                {t.status === "running" && <button type="button" aria-label={`Cancelar ${t.name}`} title="Cancelar" onClick={() => (t.cancel ? t.cancel() : void api.sftpCancel(t.id))}><Icon name="x" size={12} /></button>}
              </div>
            );
          })}
        </div>
      )}
      {sync && (
        <SyncFoldersDialog
          fromLabel={label(sources[sync.from])} toLabel={label(sources[sync.from === "left" ? "right" : "left"])}
          fromDir={sync.fromDir} toDir={sync.toDir} plan={sync.plan} error={sync.error}
          onConfirm={() => void runSync()} onCancel={() => setSync(null)}
        />
      )}
      {conflict && <ConflictDialog name={conflict.name} where={conflict.where} moving={conflict.moving} onChoose={conflict.resolve} />}
    </div>
  );
}
