import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { useConfirm } from "../lib/confirm-context";
import { errorText } from "../lib/sftp-open";
import { pathOps } from "../lib/file-paths";
import { formatSize, formatTime, nameProblem, type SftpEntry } from "../lib/sftp";
import { expandHome, joinLocal, matchesFilter, readLastDir, rememberDir, saveNameProblem, selectionSummary, withDefaultExtension, type PickKind, type PickOptions } from "../lib/file-picker";
import { useSortedEntries, useTypeAhead } from "../lib/use-file-list";
import { Icon } from "./Icon";
import { NameDialog } from "./NameDialog";
import { SortHeader } from "./SortHeader";

interface Props extends PickOptions {
  kind: PickKind;
  /** Devolve o caminho (ou os caminhos); null = cancelou. */
  onDone: (result: string[] | null) => void;
}

const LABEL: Record<PickKind, string> = { file: "Abrir", files: "Abrir", dir: "Escolher pasta", save: "Salvar" };
const ops = pathOps("local");

/**
 * Seletor de arquivos do próprio aplicativo (no lugar do diálogo do sistema): navega pelas pastas deste computador,
 * ordena, filtra por tipo, cria pastas e escolhe um arquivo, vários, uma pasta ou o nome de um arquivo a gravar.
 */
export function FilePickerDialog({ kind, title, defaultPath, filters, defaultName, purpose, onDone }: Props) {
  const confirm = useConfirm();
  const [cwd, setCwd] = useState<string | null>(null); // null = ainda abrindo
  const [pathText, setPathText] = useState("");
  const [entries, setEntries] = useState<SftpEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [filterIdx, setFilterIdx] = useState(0);
  const [name, setName] = useState(defaultName ?? "");
  const [newFolder, setNewFolder] = useState(false);
  const [home, setHome] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const filter = filters?.[filterIdx] ?? null;
  const cwdRef = useRef("");
  cwdRef.current = cwd ?? "";

  const { visible: sorted, sort, toggleSort } = useSortedEntries(entries, showHidden);
  const visible = useMemo(() => sorted.filter((e) => (kind === "dir" ? e.kind === "dir" : matchesFilter(e, filter))), [sorted, kind, filter]);

  const go = useCallback(async (path: string): Promise<boolean> => {
    setLoading(true);
    setError(null);
    try {
      const real = await api.fsResolve("local", path);
      const list = await api.fsList("local", real);
      setCwd(real);
      setPathText(real);
      setEntries(list);
      setSelected([]);
      setAnchor(null);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setLoading(false);
    }
  }, []);

  // Abre onde o chamador pediu; se não der, na última pasta usada e, por fim, na pasta pessoal.
  useEffect(() => {
    let live = true;
    void (async () => {
      let h = "";
      try { h = await api.fsHome("local"); } catch { /* sem pasta pessoal: começa nas unidades */ }
      if (!live) return;
      setHome(h);
      const wanted = defaultPath ? expandHome(defaultPath, h) : "";
      const candidates = [wanted, readLastDir(purpose) ?? "", h].filter(Boolean);
      for (const c of candidates) {
        try {
          const real = await api.fsResolve("local", c);
          // Se aponta para um arquivo, começa na pasta dele (e já o seleciona).
          try { await api.fsList("local", real); if (live) await go(real); return; } catch {
            const dir = ops.parent(real);
            if (live && (await go(dir))) { setSelected([real.slice(dir.length).replace(/^[\\/]+/, "")]); return; }
          }
        } catch { /* próximo candidato */ }
      }
      if (live) await go("");
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cancel = useCallback(() => onDone(null), [onDone]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !newFolder) cancel(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [cancel, newFolder]);

  const finish = (paths: string[]) => {
    rememberDir(purpose, kind === "dir" ? (paths[0] ?? cwdRef.current) : cwdRef.current);
    onDone(paths);
  };

  const confirmChoice = async () => {
    const dir = cwdRef.current;
    if (kind === "dir") {
      if (selected.length === 1) return finish([joinLocal(dir, selected[0])]);
      if (dir === "") return setError("Escolha uma unidade e, dentro dela, a pasta.");
      return finish([dir]);
    }
    if (kind === "save") {
      const final = withDefaultExtension(name, filter);
      const problem = saveNameProblem(final);
      if (problem) return setError(problem);
      if (dir === "") return setError("Abra uma pasta para gravar o arquivo.");
      const exists = entries.find((e) => e.name === final);
      if (exists?.kind === "dir") return setError(`«${final}» é uma pasta.`);
      if (exists) {
        const ok = (await confirm({ tone: "warning", title: "Substituir o arquivo?", message: <>Já existe <b>{final}</b> nesta pasta. Salvar substitui o conteúdo atual.</>, confirmLabel: "Substituir" })).ok;
        if (!ok) return;
      }
      return finish([joinLocal(dir, final)]);
    }
    const files = visible.filter((e) => selected.includes(e.name) && e.kind === "file");
    if (files.length === 0) return setError(kind === "files" ? "Selecione um ou mais arquivos." : "Selecione um arquivo.");
    return finish(kind === "files" ? files.map((e) => joinLocal(dir, e.name)) : [joinLocal(dir, files[0].name)]);
  };

  const open = (entry: SftpEntry) => {
    if (entry.kind === "dir") { void go(entry.path); return; }
    if (kind === "file" || kind === "files") { setSelected([entry.name]); finish([joinLocal(cwdRef.current, entry.name)]); }
    else if (kind === "save") { setName(entry.name); }
  };

  const click = (e: React.MouseEvent, entry: SftpEntry) => {
    const multi = kind === "files";
    if (multi && e.shiftKey && anchor) {
      const names = visible.map((x) => x.name);
      const [a, b] = [names.indexOf(anchor), names.indexOf(entry.name)].sort((x, y) => x - y);
      setSelected(names.slice(a, b + 1));
    } else if (multi && (e.ctrlKey || e.metaKey)) {
      setSelected((s) => (s.includes(entry.name) ? s.filter((n) => n !== entry.name) : [...s, entry.name]));
      setAnchor(entry.name);
    } else {
      setSelected([entry.name]);
      setAnchor(entry.name);
      if (kind === "save" && entry.kind === "file") setName(entry.name);
    }
  };

  const typeAhead = useTypeAhead(visible, selected, (n) => { setSelected([n]); setAnchor(n); }, listRef);

  /** Enter no campo do caminho: pasta → vai até ela; arquivo (ao abrir) → escolhe; ao gravar, vai à pasta e preenche o nome. */
  const submitPath = async () => {
    const raw = pathText.trim();
    if (!raw) return;
    const text = expandHome(raw, home);
    try {
      const real = await api.fsResolve("local", text);
      try { await api.fsList("local", real); await go(real); return; } catch { /* não é pasta */ }
      const dir = ops.parent(real);
      const base = real.slice(dir.length).replace(/^[\\/]+/, "");
      if (kind === "dir") { await go(dir); setError("Escolha uma pasta, não um arquivo."); return; }
      if (kind === "save") { if (await go(dir)) setName(base); return; }
      finish([real]);
    } catch (e) {
      if (kind === "save") {
        // O arquivo ainda não existe: vale a pasta dele, se existir, com o nome digitado.
        const dir = ops.parent(text);
        if (dir && dir !== text) {
          try { const realDir = await api.fsResolve("local", dir); if (await go(realDir)) { setName(text.slice(dir.length).replace(/^[\\/]+/, "")); return; } } catch { /* cai no erro */ }
        }
      }
      setError(errorText(e));
    }
  };

  const submitFolder = async (value: string) => {
    setNewFolder(false);
    try {
      await api.fsMkdir("local", cwdRef.current, value);
      await go(joinLocal(cwdRef.current, value));
    } catch (e) {
      setError(errorText(e));
    }
  };

  const windows = /^[A-Za-z]:/.test(home) || home.includes("\\");
  const places = useMemo(() => {
    const list: { label: string; path: string }[] = [];
    if (home) list.push({ label: "Pasta pessoal", path: home });
    list.push(windows ? { label: "Unidades", path: "" } : { label: "Raiz", path: "/" });
    return list;
  }, [home, windows]);

  const top = cwd === null || ops.isTop(cwd);
  const summary = selectionSummary(kind, selected, cwd ?? "");

  return (
    <div className="modal-backdrop">
      <div className="modal wide file-picker" role="dialog" aria-label={title} data-kind={kind} onKeyDown={(e) => {
        if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
        if (e.key === "Enter") { e.preventDefault(); const one = visible.find((v) => v.name === selected[0]); if (one && selected.length === 1 && one.kind === "dir") open(one); else void confirmChoice(); }
        else if (e.key === "Backspace") { e.preventDefault(); void go(ops.parent(cwdRef.current)); }
        else if (typeAhead(e)) e.preventDefault();
      }}>
        <h3>{title}</h3>
        <div className="picker-bar">
          <button type="button" aria-label="Pasta acima" title="Pasta acima (Backspace)" disabled={top} onClick={() => void go(ops.parent(cwdRef.current))}><Icon name="arrowUp" size={14} /></button>
          <form className="picker-path" onSubmit={(e) => { e.preventDefault(); void submitPath(); }}>
            <input aria-label="Caminho" value={pathText} onChange={(e) => setPathText(e.target.value)} spellCheck={false} placeholder="Digite um caminho e aperte Enter" />
          </form>
          <button type="button" aria-label="Nova pasta" title="Nova pasta" disabled={!cwd} onClick={() => setNewFolder(true)}><Icon name="folderPlus" size={14} /></button>
          <label className="check picker-hidden"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> ocultos</label>
        </div>
        <div className="picker-body">
          <nav className="picker-places" aria-label="Locais">
            {places.map((p) => <button key={p.label} type="button" onClick={() => void go(p.path)}>{p.label}</button>)}
          </nav>
          <div ref={listRef} className="sftp-list picker-list" role="grid" aria-label="Arquivos e pastas" aria-busy={loading} tabIndex={0}>
            <SortHeader sort={sort} onSort={toggleSort} columns={["name", "size", "modified"]} />
            {visible.length === 0 && !loading && <p className="hint sftp-empty">{kind === "dir" ? "Nenhuma subpasta." : "Nada para mostrar aqui."}</p>}
            {visible.map((e) => (
              <div
                key={e.name} role="row" aria-selected={selected.includes(e.name)} data-name={e.name}
                className={"sftp-row picker-row" + (selected.includes(e.name) ? " on" : "")}
                onClick={(ev) => click(ev, e)} onDoubleClick={() => open(e)}
              >
                <span role="gridcell" className="sftp-name" title={e.name}><Icon name={e.kind === "dir" ? "folder" : "file"} size={14} />{e.name}</span>
                <span role="gridcell">{e.kind === "file" ? formatSize(e.size) : ""}</span>
                <span role="gridcell">{formatTime(e.modified)}</span>
              </div>
            ))}
          </div>
        </div>
        {kind === "save" && (
          <label className="picker-name">Nome do arquivo
            <input aria-label="Nome do arquivo" value={name} onChange={(e) => { setName(e.target.value); setError(null); }} spellCheck={false}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void confirmChoice(); } }} />
          </label>
        )}
        {filters && filters.length > 0 && kind !== "dir" && (
          <label className="picker-filter">Tipo
            <select aria-label="Tipo de arquivo" value={filterIdx} onChange={(e) => setFilterIdx(Number(e.target.value))}>
              {filters.map((f, i) => <option key={f.name} value={i}>{f.name}{f.extensions.length ? ` (${f.extensions.map((x) => `*.${x}`).join(", ")})` : ""}</option>)}
            </select>
          </label>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions picker-actions">
          <span className="hint picker-summary" role="status">{summary}</span>
          <button type="button" onClick={cancel}>Cancelar</button>
          <button type="button" className="primary" onClick={() => void confirmChoice()}>{LABEL[kind]}</button>
        </div>
        {newFolder && (
          <NameDialog title="Nova pasta" label="Nome da pasta" confirmLabel="Criar" validate={nameProblem} onSubmit={(v) => void submitFolder(v)} onCancel={() => setNewFolder(false)} />
        )}
      </div>
    </div>
  );
}
