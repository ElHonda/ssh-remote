import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { api, asCmdError } from "../lib/api";
import { useConfirm } from "../lib/confirm-context";
import { useAskPrompt } from "../lib/prompt-context";
import { useConnectionLookup } from "../lib/connections-context";
import { FilesViewSwitch } from "./FilesViewSwitch";
import type { FilesMode } from "../lib/files-view";
import { pathOps } from "../lib/file-paths";
import { baseName, crumbs, formatMode, formatSize, formatTime, isExistsError, nameProblem, parentPath, type SftpEntry } from "../lib/sftp";
import type { CmdError } from "../types";
import { Icon } from "./Icon";
import { SortHeader } from "./SortHeader";
import { useSortedEntries, useTypeAhead } from "../lib/use-file-list";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { NameDialog } from "./NameDialog";
import { PermissionsDialog } from "./PermissionsDialog";
import { EditBar } from "./EditBar";
import { useRemoteEdits } from "../lib/use-remote-edits";
import { PasswordModal } from "./PasswordModal";

export interface SftpParams {
  /** Pasta em que abrir (da pasta atual do terminal); se não abrir, cai na pasta inicial. */
  path?: string;
  connId: string;
  host: string;
  port: number;
}

interface Transfer {
  id: string;
  kind: "up" | "down";
  name: string;
  done: number;
  total: number;
  status: "running" | "done" | "error" | "cancelled";
  message?: string;
}

type Phase = { kind: "connecting" } | { kind: "ready" } | { kind: "failed"; message: string };

const MAX_AUTH_ROUNDS = 3;

function describe(e: CmdError): string {
  switch (e.kind) {
    case "host_key_changed": return "A chave do servidor mudou desde a última conexão. Por segurança, não conectei.";
    case "host_key_unknown": return "Servidor desconhecido: a chave não foi aceita.";
    case "vault_locked": return "O cofre de senhas está bloqueado. Desbloqueie-o e tente de novo.";
    case "auth_failed": return "O servidor recusou as credenciais.";
    case "auth_cancelled": return "Autenticação cancelada.";
    case "passphrase_required": return "A chave privada pede uma passphrase.";
    case "message": return e.message;
  }
}

const errText = (e: unknown) => describe(asCmdError(e));

/**
 * Painel de arquivos (SFTP) de uma conexão: navegar, enviar, baixar, criar pasta, renomear e apagar.
 * Tudo acontece por ação sua; o aplicativo não executa comandos no servidor. Usa uma conexão própria
 * (a mesma autenticação da sessão de terminal).
 */
export function SftpPane({ params, mode, onMode }: IDockviewPanelProps<SftpParams> & { mode: FilesMode; onMode: (m: FilesMode) => void }) {
  const confirm = useConfirm();
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const askPrompt = useAskPrompt();
  const askPromptRef = useRef(askPrompt);
  askPromptRef.current = askPrompt;
  const lookup = useConnectionLookup();
  const conn = lookup(params.connId);

  const sftpId = useRef<string | null>(null);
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
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [nameAsk, setNameAsk] = useState<{ kind: "mkdir" } | { kind: "rename"; entry: SftpEntry } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; doc: Document; items: MenuItem[] } | null>(null);
  const [permAsk, setPermAsk] = useState<SftpEntry[] | null>(null);
  const cwdRef = useRef("");
  cwdRef.current = cwd;

  const { visible, sort, toggleSort } = useSortedEntries(entries, showHidden);
  const listRef = useRef<HTMLDivElement>(null);
  const selectedEntries = useMemo(() => visible.filter((e) => selected.includes(e.name)), [visible, selected]);

  // ---- conexão ------------------------------------------------------------------------------
  useEffect(() => {
    let live = true;
    const id = `sftp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setPhase({ kind: "connecting" });
    void (async () => {
      let passphrase: string | undefined;
      try {
        for (let round = 0; ; round++) {
          try {
            const home = await api.sftpOpen(params.connId, id, passphrase, (req) => askPromptRef.current(req));
            if (!live) { void api.sftpClose(id); return; }
            sftpId.current = id;
            setPhase({ kind: "ready" });
            await openAt(params.path, home, id);
            return;
          } catch (e) {
            const err = asCmdError(e);
            if (!live) return;
            if (err.kind === "host_key_unknown" && round < MAX_AUTH_ROUNDS) {
              const ok = (await confirmRef.current({
                tone: "warning", title: "Host desconhecido",
                message: <>Primeira conexão com <b>{err.host}:{err.port}</b>. Confira a impressão digital da chave com o administrador antes de confiar.</>,
                detail: err.fingerprint, confirmLabel: "Confiar e continuar",
              })).ok;
              if (!ok) throw e;
              await api.trustHost(err.host, err.port, err.fingerprint);
              continue;
            }
            if (err.kind === "passphrase_required" && round < MAX_AUTH_ROUNDS) {
              const v = await new Promise<string | null>((resolve) => setPassphraseAsk({ path: err.path, resolve }));
              if (v === null) throw e;
              passphrase = v;
              continue;
            }
            throw e;
          }
        }
      } catch (e) {
        if (live) setPhase({ kind: "failed", message: errText(e) });
      }
    })();
    return () => {
      live = false;
      if (sftpId.current === id) sftpId.current = null;
      void api.sftpClose(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.connId, attempt]);

  // ---- navegação ----------------------------------------------------------------------------
  const go = useCallback(async (path: string, id = sftpId.current, keepError = false) => {
    if (!id) return;
    setLoading(true);
    if (!keepError) setListError(null);
    try {
      const real = await api.sftpResolve(id, path);
      const list = await api.sftpList(id, real);
      if (sftpId.current !== id) return;
      setCwd(real);
      setPathText(real);
      setEntries(list);
      setSelected([]);
      setAnchor(null);
    } catch (e) {
      setListError(errText(e));
      setPathText(cwdRef.current);
    } finally {
      setLoading(false);
    }
  }, []);

  /** Abre `path` (a pasta atual do terminal) se existir; senão, a pasta inicial do usuário. */
  const openAt = async (path: string | undefined, home: string, id: string) => {
    if (path) {
      try { await api.fsResolve(id, path); await go(path, id); return; } catch { /* some ou sem acesso: cai na pasta inicial */ }
    }
    await go(home, id);
  };

  /** Recarrega a pasta; `keepError` mantém o aviso de uma ação que acabou de falhar. */
  const refresh = (keepError = false) => void go(cwdRef.current || "/", sftpId.current, keepError);

  // ---- seleção ------------------------------------------------------------------------------
  const clickEntry = (e: React.MouseEvent, entry: SftpEntry) => {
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
  const patchTransfer = (id: string, patch: Partial<Transfer>) =>
    setTransfers((t) => t.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  /** Executa uma transferência; se o destino já existe, pergunta antes de substituir. */
  const runTransfer = async (
    kind: "up" | "down", name: string,
    start: (transferId: string, overwrite: boolean, onProgress: (d: number, t: number) => void) => Promise<number>,
  ) => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setTransfers((t) => [...t, { id, kind, name, done: 0, total: 0, status: "running" }]);
    const onProgress = (done: number, total: number) => patchTransfer(id, { done, total });
    let overwrite = false;
    for (;;) {
      try {
        const bytes = await start(id, overwrite, onProgress);
        patchTransfer(id, { status: "done", done: bytes, total: bytes });
        return true;
      } catch (e) {
        const message = errText(e);
        if (!overwrite && isExistsError(message)) {
          const ok = (await confirmRef.current({
            tone: "warning", title: "Substituir?",
            message: <>Já existe <b>{name}</b> no destino. Substituir apaga o conteúdo atual.</>,
            confirmLabel: "Substituir",
          })).ok;
          if (ok) { overwrite = true; continue; }
          patchTransfer(id, { status: "cancelled", message: "Não substituído" });
          return false;
        }
        patchTransfer(id, { status: message === "cancelado" ? "cancelled" : "error", message: message === "cancelado" ? "Cancelado" : message });
        return false;
      }
    }
  };

  const download = async (targets: SftpEntry[]) => {
    const id = sftpId.current;
    const items = targets.filter((t) => t.kind === "file" || t.kind === "dir");
    if (!id || items.length === 0) return;
    const dir = await openDialog({ directory: true, multiple: false, title: "Salvar em…" });
    if (typeof dir !== "string") return;
    const from = cwdRef.current;
    for (const f of items) {
      if (f.kind === "dir") {
        // Pasta inteira: a mesma cópia dos dois painéis (servidor → este computador), com tudo dentro.
        await runTransfer("down", f.name, async (tid, ow, prog) =>
          (await api.fsCopy(id, from, f.name, "local", dir, ow ? "overwrite" : "fail", tid, (p) => prog(p.done, p.total))).bytes);
      } else {
        await runTransfer("down", f.name, (tid, ow, prog) => api.sftpDownload(id, tid, from, f.name, dir, ow, prog));
      }
    }
  };

  const upload = async () => {
    const id = sftpId.current;
    if (!id) return;
    const picked = await openDialog({ multiple: true, directory: false, title: "Enviar arquivos" });
    const paths = Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
    if (paths.length === 0) return;
    const to = cwdRef.current;
    for (const p of paths) {
      await runTransfer("up", baseName(p), (tid, ow, prog) => api.sftpUpload(id, tid, p, to, ow, prog));
    }
    if (cwdRef.current === to) refresh();
  };

  /** Envia uma pasta inteira deste computador para a pasta atual do servidor. */
  const uploadFolder = async () => {
    const id = sftpId.current;
    if (!id) return;
    const picked = await openDialog({ multiple: false, directory: true, title: "Enviar pasta" });
    if (typeof picked !== "string") return;
    const to = cwdRef.current;
    const parent = pathOps("local").parent(picked);
    const name = baseName(picked);
    await runTransfer("up", name, async (tid, ow, prog) =>
      (await api.fsCopy("local", parent, name, id, to, ow ? "overwrite" : "fail", tid, (p) => prog(p.done, p.total))).bytes);
    if (cwdRef.current === to) refresh();
  };

  const remove = async (targets: SftpEntry[]) => {
    const id = sftpId.current;
    if (!id || targets.length === 0) return;
    const dirs = targets.filter((t) => t.kind === "dir" && !t.symlink);
    const names = targets.map((t) => t.name).join(", ");
    const ok = (await confirmRef.current({
      tone: "danger", title: targets.length === 1 ? "Apagar do servidor?" : `Apagar ${targets.length} itens do servidor?`,
      message: <>
        <b>{names}</b> será apagado de <b>{cwdRef.current}</b> no servidor. Isso não pode ser desfeito.
        {dirs.length > 0 && <> {dirs.length === 1 ? "A pasta" : "As pastas"} e <b>tudo o que há dentro</b> também {dirs.length === 1 ? "será apagado" : "serão apagados"}.</>}
      </>,
      confirmLabel: "Apagar",
    })).ok;
    if (!ok) return;
    let failed = false;
    try {
      for (const t of targets) await api.sftpRemove(id, cwdRef.current, t.name, t.kind === "dir" && !t.symlink);
    } catch (e) {
      failed = true;
      setListError(errText(e));
    }
    refresh(failed);
  };

  const submitPermissions = async (mode: number, recursive: boolean) => {
    const id = sftpId.current;
    const targets = permAsk;
    setPermAsk(null);
    if (!id || !targets) return;
    let failed = false;
    try {
      for (const t of targets) await api.fsChmod(id, cwdRef.current, t.name, mode, recursive);
    } catch (e) {
      failed = true;
      setListError(errText(e));
    }
    refresh(failed);
  };

  const submitName = async (value: string) => {
    const id = sftpId.current;
    const ask = nameAsk;
    setNameAsk(null);
    if (!id || !ask) return;
    let failed = false;
    try {
      if (ask.kind === "mkdir") await api.sftpMkdir(id, cwdRef.current, value);
      else if (value !== ask.entry.name) await api.sftpRename(id, cwdRef.current, ask.entry.name, value);
    } catch (e) {
      failed = true;
      setListError(errText(e));
    }
    refresh(failed);
  };

  const open = (entry: SftpEntry) => {
    if (entry.kind === "dir") void go(entry.path);
    else if (entry.kind === "file") void download([entry]);
  };

  const rowMenu = (e: React.MouseEvent, entry: SftpEntry) => {
    e.preventDefault();
    const sel = selected.includes(entry.name) ? selectedEntries : [entry];
    if (!selected.includes(entry.name)) { setSelected([entry.name]); setAnchor(entry.name); }
    const one = sel.length === 1 ? sel[0] : null;
    setMenu({
      x: e.clientX, y: e.clientY, doc: e.currentTarget.ownerDocument,
      items: [
        ...(one?.kind === "dir" ? [{ label: "Abrir", onSelect: () => open(one) }] : []),
        { label: "Editar", disabled: !one || one.kind !== "file", onSelect: () => one && void startEdit(one) },
        { label: "Baixar…", disabled: !sel.some((t) => t.kind === "file" || t.kind === "dir"), onSelect: () => void download(sel) },
        { label: "Renomear", disabled: !one, onSelect: () => one && setNameAsk({ kind: "rename", entry: one }) },
        { label: "Permissões…", onSelect: () => setPermAsk(sel) },
        { label: "Apagar…", danger: true, onSelect: () => void remove(sel) },
      ],
    });
  };

  const remoteEdits = useRemoteEdits(
    () => sftpId.current,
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
    else if (e.key === "Enter" && selectedEntries.length === 1) { e.preventDefault(); open(selectedEntries[0]); }
    else if (e.key === "Backspace") { e.preventDefault(); void go(parentPath(cwdRef.current)); }
    else if ((e.key === "a" || e.key === "A") && (e.ctrlKey || e.metaKey)) { e.preventDefault(); setSelected(visible.map((x) => x.name)); }
  };

  const title = conn ? `${conn.name} (${params.host})` : params.host;

  if (phase.kind !== "ready") {
    return (
      <div className="sftp sftp-state" role="status">
        <FilesViewSwitch mode={mode} onChange={onMode} />
        <Icon name="files" size={34} />
        {phase.kind === "connecting" ? (
          <p>Conectando a <b>{title}</b>…</p>
        ) : (
          <>
            <p className="error" role="alert">{phase.message}</p>
            <button type="button" className="primary" onClick={() => setAttempt((n) => n + 1)}>Tentar de novo</button>
          </>
        )}
        {passphraseAsk && (
          <PasswordModal
            title="Passphrase da chave" hint={passphraseAsk.path}
            onCancel={() => { passphraseAsk.resolve(null); setPassphraseAsk(null); }}
            onSubmit={(v) => { passphraseAsk.resolve(v); setPassphraseAsk(null); }}
          />
        )}
      </div>
    );
  }

  const busy = transfers.some((t) => t.status === "running");
  return (
    <div className="sftp" onKeyDown={onKeyDown}>
      <div className="sftp-bar">
        <FilesViewSwitch mode={mode} onChange={onMode} />
        <button type="button" title="Pasta acima (Backspace)" aria-label="Pasta acima" disabled={cwd === "/"} onClick={() => void go(parentPath(cwd))}><Icon name="arrowUp" size={14} /></button>
        <button type="button" title="Atualizar" aria-label="Atualizar" onClick={() => refresh()}><Icon name="restore" size={14} /></button>
        <form className="sftp-path" onSubmit={(e) => { e.preventDefault(); void go(pathText.trim() || "/"); }}>
          <input aria-label="Caminho" value={pathText} onChange={(e) => setPathText(e.target.value)} spellCheck={false} />
        </form>
        <button type="button" title="Nova pasta" aria-label="Nova pasta" onClick={() => setNameAsk({ kind: "mkdir" })}><Icon name="folderPlus" size={14} /> <span>Nova pasta</span></button>
        <button type="button" title="Enviar arquivos para esta pasta" aria-label="Enviar arquivos" onClick={() => void upload()}><Icon name="upload" size={14} /> <span>Enviar</span></button>
        <button type="button" title="Enviar uma pasta inteira para esta pasta" aria-label="Enviar pasta" onClick={() => void uploadFolder()}><Icon name="folderPlus" size={14} /> <span>Enviar pasta</span></button>
        <button type="button" title="Baixar o que está selecionado (arquivos e pastas)" aria-label="Baixar" disabled={!selectedEntries.some((t) => t.kind === "file" || t.kind === "dir")} onClick={() => void download(selectedEntries)}><Icon name="download" size={14} /> <span>Baixar</span></button>
        <button type="button" title="Apagar os itens selecionados (Delete)" aria-label="Apagar" className="danger" disabled={selectedEntries.length === 0} onClick={() => void remove(selectedEntries)}><Icon name="trash" size={14} /></button>
      </div>
      <nav className="sftp-crumbs" aria-label="Trilha">
        {crumbs(cwd).map((c, i) => (
          <span key={c.path}>{i > 1 && <i>/</i>}<button type="button" onClick={() => void go(c.path)}>{c.name}</button></span>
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
            key={e.name} role="row" aria-selected={selected.includes(e.name)} data-name={e.name}
            className={"sftp-row" + (selected.includes(e.name) ? " on" : "")}
            onClick={(ev) => clickEntry(ev, e)} onDoubleClick={() => open(e)} onContextMenu={(ev) => rowMenu(ev, e)}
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
      {transfers.length > 0 && (
        <div className="sftp-transfers" aria-label="Transferências">
          <div className="sftp-transfers-head">
            <span>Transferências{busy ? "…" : ""}</span>
            <button type="button" disabled={busy && transfers.every((t) => t.status === "running")} onClick={() => setTransfers((t) => t.filter((x) => x.status === "running"))}>Limpar concluídas</button>
          </div>
          {transfers.map((t) => (
            <div key={t.id} className={`sftp-transfer ${t.status}`} data-status={t.status}>
              <Icon name={t.kind === "up" ? "upload" : "download"} size={13} />
              <span className="sftp-tname" title={t.name}>{t.name}</span>
              <progress value={t.total ? t.done : undefined} max={t.total || 1} aria-label={`Progresso de ${t.name}`} />
              <span className="sftp-tinfo">
                {t.status === "running" ? `${formatSize(t.done)} / ${t.total ? formatSize(t.total) : "…"}`
                  : t.status === "done" ? `Concluído (${formatSize(t.done)})` : t.message ?? ""}
              </span>
              {t.status === "running" && <button type="button" aria-label={`Cancelar ${t.name}`} title="Cancelar" onClick={() => void api.sftpCancel(t.id)}><Icon name="x" size={12} /></button>}
            </div>
          ))}
        </div>
      )}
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
    </div>
  );
}

