import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { useConfirm } from "../lib/confirm-context";
import { useAskPrompt } from "../lib/prompt-context";
import { useConnectionList } from "../lib/connections-context";
import { useDockActions } from "../lib/dock-actions-context";
import { pathOps } from "../lib/file-paths";
import { openSftp, errorText } from "../lib/sftp-open";
import { formatMode, formatSize, formatTime, nameProblem, type SftpEntry } from "../lib/sftp";
import { Icon } from "./Icon";
import { SortHeader } from "./SortHeader";
import { useSortedEntries, useTypeAhead } from "../lib/use-file-list";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { NameDialog } from "./NameDialog";
import { isWslEndpoint, wslEndpoint } from "../lib/wsl";
import { PermissionsDialog } from "./PermissionsDialog";
import { EditBar } from "./EditBar";
import { useRemoteEdits } from "../lib/use-remote-edits";
import { PasswordModal } from "./PasswordModal";

/** O que o painel de dois lados precisa saber de cada lado para copiar. */
export interface PaneHandle {
  /** "local" ou o id da sessão SFTP; null enquanto não conectou. */
  epId(): string | null;
  cwd(): string;
  selection(): SftpEntry[];
  refresh(): void;
}

export const DRAG_TYPE = "application/x-sshr-pane";

interface Props {
  side: "left" | "right";
  /** "local" (este computador) ou o id de uma conexão. */
  source: string;
  onSource: (source: string) => void;
  active: boolean;
  onActivate: () => void;
  /** Pediram para copiar a seleção deste lado para o outro (botão do menu, F5 ou soltar aqui o que veio do outro). */
  onCopy: (from: "left" | "right") => void;
  /** Pediram para mover a seleção deste lado para o outro (menu ou F6). */
  onMove: (from: "left" | "right") => void;
  onDropFrom: (from: "left" | "right") => void;
  /** Pasta remota em que abrir (da pasta atual do terminal), se este lado for um servidor. */
  initialPath?: string;
}

type Phase = { kind: "connecting" } | { kind: "ready" } | { kind: "failed"; message: string };

/** Um lado da visão em dois painéis: este computador ou uma conexão, com navegação e ações básicas. */
export const FilePane = forwardRef<PaneHandle, Props>(function FilePane({ side, source, onSource, active, onActivate, onCopy, onMove, onDropFrom, initialPath }, ref) {
  const confirm = useConfirm();
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const askPrompt = useAskPrompt();
  const askPromptRef = useRef(askPrompt);
  askPromptRef.current = askPrompt;
  const connections = useConnectionList();
  const { prepareConnection } = useDockActions();
  const prepareRef = useRef(prepareConnection);
  prepareRef.current = prepareConnection;

  const wslDistro = (() => { const c = connections.find((x) => x.id === source); return c?.protocol === "wsl" ? c.host : null; })();
  const ops = pathOps(source === "local" ? "local" : "remote");
  const opsRef = useRef(ops);
  opsRef.current = ops;
  const epRef = useRef<string | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "connecting" });
  const [attempt, setAttempt] = useState(0);
  const [passphraseAsk, setPassphraseAsk] = useState<{ path: string; resolve: (v: string | null) => void } | null>(null);
  const [cwd, setCwd] = useState("");
  const [pathText, setPathText] = useState("");
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(true);
  const [nameAsk, setNameAsk] = useState<{ kind: "mkdir" } | { kind: "rename"; entry: SftpEntry } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; doc: Document; items: MenuItem[] } | null>(null);
  const [dropOver, setDropOver] = useState(false);
  const [permAsk, setPermAsk] = useState<SftpEntry[] | null>(null);
  const cwdRef = useRef("");
  cwdRef.current = cwd;

  const { visible, sort, toggleSort } = useSortedEntries(entries, showHidden);
  const listRef = useRef<HTMLDivElement>(null);
  const selectedEntries = useMemo(() => visible.filter((e) => selected.includes(e.name)), [visible, selected]);
  const selRef = useRef<SftpEntry[]>([]);
  selRef.current = selectedEntries;

  const go = useCallback(async (path: string, ep = epRef.current, keepError = false) => {
    if (!ep) return;
    setLoading(true);
    if (!keepError) setListError(null);
    try {
      const real = await api.fsResolve(ep, path);
      const list = await api.fsList(ep, real);
      if (epRef.current !== ep) return;
      setCwd(real);
      setPathText(real);
      setEntries(list);
      setSelected([]);
      setAnchor(null);
    } catch (e) {
      setListError(errorText(e));
      setPathText(cwdRef.current);
    } finally {
      setLoading(false);
    }
  }, []);
  /** Abre `path` (a pasta atual do terminal) se existir; senão, a pasta inicial. */
  const openAt = async (path: string | undefined, home: string, id: string) => {
    if (path) {
      try { await api.fsResolve(id, path); await go(path, id); return; } catch { /* cai na pasta inicial */ }
    }
    await go(home, id);
  };
  const refresh = (keepError = false) => void go(cwdRef.current, epRef.current, keepError);

  useImperativeHandle(ref, () => ({
    epId: () => epRef.current,
    cwd: () => cwdRef.current,
    selection: () => selRef.current,
    refresh: () => void go(cwdRef.current, epRef.current),
  }), [go]);

  // ---- origem: este computador ou uma conexão -----------------------------------------------
  useEffect(() => {
    let live = true;
    const id = source === "local" ? "local" : wslDistro ? wslEndpoint(wslDistro) : `pane-${side}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    epRef.current = null;
    setPhase({ kind: "connecting" });
    setEntries([]); setSelected([]); setCwd(""); setPathText(""); setListError(null);
    void (async () => {
      try {
        let home: string;
        if (source === "local") {
          home = await api.fsHome("local");
        } else if (wslDistro) {
          home = await api.fsHome(id); // a distro é lida pelo caminho de rede do Windows: sem SFTP, sem cofre
        } else {
          if (!(await prepareRef.current(source))) throw new Error("Cofre bloqueado: desbloqueie para conectar.");
          home = await openSftp(source, id, {
            confirmTrust: async (host, port, fp) => (await confirmRef.current({
              tone: "warning", title: "Host desconhecido",
              message: <>Primeira conexão com <b>{host}:{port}</b>. Confira a impressão digital da chave com o administrador antes de confiar.</>,
              detail: fp, confirmLabel: "Confiar e continuar",
            })).ok,
            askPassphrase: (path) => new Promise<string | null>((resolve) => setPassphraseAsk({ path, resolve })),
            askPrompt: (req) => askPromptRef.current(req),
          }, () => live);
          if (!live) { void api.sftpClose(id); return; }
        }
        epRef.current = id;
        setPhase({ kind: "ready" });
        await openAt(source === "local" ? undefined : initialPath, home, id);
      } catch (e) {
        if (live) setPhase({ kind: "failed", message: e instanceof Error ? e.message : errorText(e) });
      }
    })();
    return () => {
      live = false;
      if (epRef.current === id) epRef.current = null;
      if (id !== "local" && !isWslEndpoint(id)) void api.sftpClose(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, attempt]);

  // ---- seleção ------------------------------------------------------------------------------
  const clickEntry = (e: React.MouseEvent, entry: SftpEntry) => {
    onActivate();
    if (e.shiftKey && anchor) {
      const names = visible.map((x) => x.name);
      const [a, b] = [names.indexOf(anchor), names.indexOf(entry.name)].sort((x, y) => x - y);
      setSelected(names.slice(a, b + 1));
    } else if (e.ctrlKey || e.metaKey) {
      setSelected((s) => (s.includes(entry.name) ? s.filter((n) => n !== entry.name) : [...s, entry.name]));
      setAnchor(entry.name);
    } else {
      setSelected([entry.name]);
      setAnchor(entry.name);
    }
  };

  // ---- ações --------------------------------------------------------------------------------
  const remove = async (targets: SftpEntry[]) => {
    const ep = epRef.current;
    if (!ep || targets.length === 0) return;
    const where = source === "local" ? "deste computador" : wslDistro ? "da distribuição WSL" : "do servidor";
    const dirs = targets.filter((t) => t.kind === "dir" && !t.symlink);
    const ok = (await confirmRef.current({
      tone: "danger", title: targets.length === 1 ? `Apagar ${where}?` : `Apagar ${targets.length} itens ${where}?`,
      message: <>
        <b>{targets.map((t) => t.name).join(", ")}</b> será apagado de <b>{cwdRef.current}</b> {where}. Isso não pode ser desfeito.
        {dirs.length > 0 && <> {dirs.length === 1 ? "A pasta" : "As pastas"} e <b>tudo o que há dentro</b> também {dirs.length === 1 ? "será apagado" : "serão apagados"}.</>}
      </>,
      confirmLabel: "Apagar",
    })).ok;
    if (!ok) return;
    let failed = false;
    try {
      for (const t of targets) await api.fsRemove(ep, cwdRef.current, t.name, t.kind === "dir" && !t.symlink);
    } catch (e) {
      failed = true;
      setListError(errorText(e));
    }
    refresh(failed);
  };

  const submitPermissions = async (mode: number, recursive: boolean) => {
    const ep = epRef.current;
    const targets = permAsk;
    setPermAsk(null);
    if (!ep || !targets) return;
    let failed = false;
    try {
      for (const t of targets) await api.fsChmod(ep, cwdRef.current, t.name, mode, recursive);
    } catch (e) {
      failed = true;
      setListError(errorText(e));
    }
    refresh(failed);
  };

  const submitName = async (value: string) => {
    const ep = epRef.current;
    const ask = nameAsk;
    setNameAsk(null);
    if (!ep || !ask) return;
    let failed = false;
    try {
      if (ask.kind === "mkdir") await api.fsMkdir(ep, cwdRef.current, value);
      else if (value !== ask.entry.name) await api.fsRename(ep, cwdRef.current, ask.entry.name, value);
    } catch (e) {
      failed = true;
      setListError(errorText(e));
    }
    refresh(failed);
  };

  const open = (entry: SftpEntry) => {
    if (entry.kind === "dir") void go(entry.path);
  };

  const rowMenu = (e: React.MouseEvent, entry: SftpEntry) => {
    e.preventDefault();
    onActivate();
    const sel = selected.includes(entry.name) ? selectedEntries : [entry];
    if (!selected.includes(entry.name)) { setSelected([entry.name]); setAnchor(entry.name); }
    const one = sel.length === 1 ? sel[0] : null;
    setMenu({
      x: e.clientX, y: e.clientY, doc: e.currentTarget.ownerDocument,
      items: [
        ...(one?.kind === "dir" ? [{ label: "Abrir", onSelect: () => open(one) }] : []),
        ...(one?.kind === "file" && source !== "local" && !wslDistro ? [{ label: "Editar", onSelect: () => void startEdit(one) }] : []),
        { label: `Copiar para o outro lado (F5)`, onSelect: () => onCopy(side) },
        { label: `Mover para o outro lado (F6)`, onSelect: () => onMove(side) },
        { label: "Renomear", disabled: !one, onSelect: () => one && setNameAsk({ kind: "rename", entry: one }) },
        { label: "Permissões…", onSelect: () => setPermAsk(sel) },
        { label: "Apagar…", danger: true, onSelect: () => void remove(sel) },
      ],
    });
  };

  const remoteEdits = useRemoteEdits(
    () => epRef.current,
    async (name) => (await confirmRef.current({
      tone: "warning", title: "O arquivo mudou no servidor",
      message: <><b>{name}</b> foi alterado no servidor depois que você o abriu. Enviar agora <b>substitui essa mudança</b> pela sua versão.</>,
      confirmLabel: "Enviar mesmo assim",
    })).ok,
  );
  const startEdit = async (entry: SftpEntry) => {
    const problem = await remoteEdits.edit(cwdRef.current, entry.name);
    if (problem) setListError(problem);
  };
  const discardEdit = async (id: string) => {
    const e = remoteEdits.edits.find((x) => x.id === id);
    if (e?.changed && !(await confirmRef.current({
      tone: "danger", title: "Descartar as alterações?",
      message: <>As alterações de <b>{e.name}</b> que ainda não foram enviadas serão perdidas. O servidor não é alterado.</>,
      confirmLabel: "Descartar",
    })).ok) return;
    remoteEdits.discard(id);
  };

  const typeAhead = useTypeAhead(visible, selected, (name) => { setSelected([name]); setAnchor(name); }, listRef);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement) return;
    if (typeAhead(e)) { e.preventDefault(); return; }
    if (e.key === "Delete" && selectedEntries.length) { e.preventDefault(); void remove(selectedEntries); }
    else if (e.key === "F2" && selectedEntries.length === 1) { e.preventDefault(); setNameAsk({ kind: "rename", entry: selectedEntries[0] }); }
    else if (e.key === "F7") { e.preventDefault(); setNameAsk({ kind: "mkdir" }); }
    else if (e.key === "Enter" && selectedEntries.length === 1) { e.preventDefault(); open(selectedEntries[0]); }
    else if (e.key === "Backspace") { e.preventDefault(); void go(opsRef.current.parent(cwdRef.current)); }
    else if ((e.key === "a" || e.key === "A") && (e.ctrlKey || e.metaKey)) { e.preventDefault(); setSelected(visible.map((x) => x.name)); }
  };

  const connName = (id: string) => connections.find((c) => c.id === id)?.name ?? id;
  const sourceLabel = source === "local" ? "Este computador" : connName(source);

  const header = (
    <div className="pane-source">
      <select aria-label={`Origem do painel ${side === "left" ? "esquerdo" : "direito"}`} value={source} onChange={(e) => onSource(e.target.value)}>
        <option value="local">Este computador</option>
        {connections.map((c) => <option key={c.id} value={c.id}>{c.protocol === "wsl" ? `${c.name} (WSL: ${c.host})` : `${c.name} (${c.host})`}</option>)}
      </select>
    </div>
  );

  if (phase.kind !== "ready") {
    return (
      <section className={"file-pane" + (active ? " active" : "")} aria-label={`Painel ${side === "left" ? "esquerdo" : "direito"}: ${sourceLabel}`} onMouseDown={onActivate}>
        {header}
        <div className="sftp-state" role="status">
          <Icon name="files" size={30} />
          {phase.kind === "connecting" ? <p>Conectando a <b>{sourceLabel}</b>…</p> : (
            <>
              <p className="error" role="alert">{phase.message}</p>
              <button type="button" className="primary" onClick={() => setAttempt((n) => n + 1)}>Tentar de novo</button>
            </>
          )}
        </div>
        {passphraseAsk && (
          <PasswordModal
            title="Passphrase da chave" hint={passphraseAsk.path}
            onCancel={() => { passphraseAsk.resolve(null); setPassphraseAsk(null); }}
            onSubmit={(v) => { passphraseAsk.resolve(v); setPassphraseAsk(null); }}
          />
        )}
      </section>
    );
  }

  const top = ops.isTop(cwd);
  return (
    <section
      className={"file-pane" + (active ? " active" : "") + (dropOver ? " drop" : "")}
      aria-label={`Painel ${side === "left" ? "esquerdo" : "direito"}: ${sourceLabel}`}
      onMouseDown={onActivate} onKeyDown={onKeyDown}
      onDragEnter={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.stopPropagation(); } }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; setDropOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOver(false); }}
      onDrop={(e) => {
        setDropOver(false);
        const from = e.dataTransfer.getData(DRAG_TYPE);
        if (from !== "left" && from !== "right") return;
        e.preventDefault();
        e.stopPropagation();
        if (from !== side) onDropFrom(from);
      }}
    >
      {header}
      <div className="sftp-bar">
        <button type="button" title="Pasta acima (Backspace)" aria-label="Pasta acima" disabled={top} onClick={() => void go(ops.parent(cwd))}><Icon name="arrowUp" size={14} /></button>
        <button type="button" title="Atualizar" aria-label="Atualizar" onClick={() => refresh()}><Icon name="restore" size={14} /></button>
        <form className="sftp-path" onSubmit={(e) => { e.preventDefault(); void go(pathText.trim()); }}>
          <input aria-label="Caminho" value={pathText} onChange={(e) => setPathText(e.target.value)} spellCheck={false} placeholder={source === "local" ? "Unidades" : "/"} />
        </form>
        <button type="button" title="Nova pasta (F7)" aria-label="Nova pasta" onClick={() => setNameAsk({ kind: "mkdir" })}><Icon name="folderPlus" size={14} /></button>
        <button type="button" title="Apagar os itens selecionados (Delete)" aria-label="Apagar" className="danger" disabled={selectedEntries.length === 0} onClick={() => void remove(selectedEntries)}><Icon name="trash" size={14} /></button>
      </div>
      <nav className="sftp-crumbs" aria-label="Trilha">
        {ops.crumbs(cwd).map((c, i) => (
          <span key={c.path || "root"}>{i > 1 && <i>/</i>}<button type="button" onClick={() => void go(c.path)}>{c.name}</button></span>
        ))}
        <label className="check sftp-hidden"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> ocultos</label>
      </nav>
      {listError && <p className="error sftp-error" role="alert">{listError}</p>}
      <EditBar edits={remoteEdits.edits} onSave={(id) => void remoteEdits.save(id)} onDiscard={(id) => void discardEdit(id)} />
      <div ref={listRef} className="sftp-list" role="grid" aria-label="Arquivos" aria-busy={loading} tabIndex={0}>
        <SortHeader sort={sort} onSort={toggleSort} />
        {visible.length === 0 && !loading && <p className="hint sftp-empty">Pasta vazia.</p>}
        {visible.map((e) => (
          <div
            key={e.name} role="row" aria-selected={selected.includes(e.name)} data-name={e.name} draggable
            className={"sftp-row" + (selected.includes(e.name) ? " on" : "")}
            onClick={(ev) => clickEntry(ev, e)} onDoubleClick={() => open(e)} onContextMenu={(ev) => rowMenu(ev, e)}
            // Apertar o botão num item fora da seleção seleciona só ele (assim o arrastar já leva o item certo,
            // sem mexer na tela durante o `dragstart`, o que cancelaria o arrastar).
            onMouseDown={(ev) => { if (ev.button === 0 && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !selected.includes(e.name)) { setSelected([e.name]); setAnchor(e.name); selRef.current = [e]; } }}
            onDragStart={(ev) => {
              // O arrastar da árvore (react-dnd) cancela todo arrasto que não é dele: este não pode chegar lá.
              ev.stopPropagation();
              ev.dataTransfer.setData(DRAG_TYPE, side);
              ev.dataTransfer.effectAllowed = "copy";
            }}
          >
            <span role="gridcell" className="sftp-name" title={e.symlink ? `${e.name} (link)` : e.name}>
              <Icon name={e.kind === "dir" ? "folder" : "file"} size={14} />{e.name}{e.symlink && <em>→</em>}
            </span>
            <span role="gridcell">{e.kind === "file" ? formatSize(e.size) : ""}</span>
            <span role="gridcell">{formatTime(e.modified)}</span>
            <span role="gridcell" className="mono">{formatMode(e.mode)}</span>
          </div>
        ))}
      </div>
      {nameAsk && (
        <NameDialog
          title={nameAsk.kind === "mkdir" ? "Nova pasta" : "Renomear"}
          label={nameAsk.kind === "mkdir" ? "Nome da pasta" : `Novo nome para ${nameAsk.entry.name}`}
          initial={nameAsk.kind === "rename" ? nameAsk.entry.name : ""}
          confirmLabel={nameAsk.kind === "mkdir" ? "Criar" : "Renomear"}
          validate={nameProblem}
          onSubmit={(v) => void submitName(v)}
          onCancel={() => setNameAsk(null)}
        />
      )}
      {permAsk && (
        <PermissionsDialog
          names={permAsk.map((t) => t.name)} initial={permAsk[0].mode} hasDir={permAsk.some((t) => t.kind === "dir")}
          onSubmit={(m, r) => void submitPermissions(m, r)} onCancel={() => setPermAsk(null)}
        />
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} doc={menu.doc} onClose={() => setMenu(null)} />}
    </section>
  );
});
