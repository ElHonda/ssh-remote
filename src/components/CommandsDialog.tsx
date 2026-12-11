import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { CommandHistory } from "../lib/command-history";
import { rejectMessage, rejectReason } from "../lib/command-history";
import { relativeTime, rowKey, scopeName } from "../lib/commands-manage";
import { useConfirm } from "../lib/confirm-context";
import type { CommandAssistMode, Connection } from "../types";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { Icon } from "./Icon";
import { NameDialog } from "./NameDialog";
import { usePicker } from "../lib/picker-context";
import { api, asCmdError } from "../lib/api";
import { buildCommandsExport, parseCommandsExport, remapScopes } from "../lib/commands-io";

interface Props {
  history: CommandHistory;
  /** Conexões existentes (para nomear e escolher o destino). */
  connections: readonly Connection[];
  mode: CommandAssistMode;
  /** Cria um snippet a partir do comando; devolve o nome dado ou o motivo de não ter criado. */
  onCreateSnippet: (command: string) => { name: string } | { error: string };
  onClose: () => void;
}

/**
 * «Comandos lembrados»: o que o assistente guardou, por conexão. Dá para buscar, fixar, adicionar,
 * editar, copiar para outra conexão, criar um snippet e remover. Tudo é local; nada vai ao servidor.
 */
export function CommandsDialog({ history, connections, mode, onCreateSnippet, onClose }: Props) {
  const confirm = useConfirm();
  const pick = usePicker();
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => history.onChange(refresh), [history]);

  const [scope, setScope] = useState<string | null>(null); // null = todas as conexões
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addScope, setAddScope] = useState("");
  const [addText, setAddText] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ scope: string; c: string } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const copyBtn = useRef<HTMLButtonElement>(null);

  // Escopos com comandos + as conexões existentes (para o filtro e o destino de «adicionar»).
  const scopes = history.scopes();
  const filterOptions = useMemo(() => {
    const ids = new Set<string>([...scopes, ...connections.map((c) => c.id)]);
    return [...ids]
      .map((id) => ({ id, name: scopeName(id, connections), count: history.size(id) }))
      .filter((o) => o.count > 0 || connections.some((c) => c.id === o.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connections, history.size(), scopes.join("|")]);

  // Se a conexão do filtro ficou sem nada (apagada daqui), volta para todas.
  useEffect(() => { if (scope !== null && !filterOptions.some((o) => o.id === scope)) setScope(null); }, [scope, filterOptions]);

  const rows = history.rows(scope, query);
  const selectedRows = rows.filter((r) => selected.includes(rowKey(r.scope, r.c)));
  const one = selectedRows.length === 1 ? selectedRows[0] : null;
  const total = history.size();

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (menu) return;
      onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose, menu]);

  const click = (e: React.MouseEvent, k: string) => {
    if (e.shiftKey && anchor) {
      const keys = rows.map((r) => rowKey(r.scope, r.c));
      const [a, b] = [keys.indexOf(anchor), keys.indexOf(k)].sort((x, y) => x - y);
      setSelected(keys.slice(a, b + 1));
    } else if (e.ctrlKey || e.metaKey) {
      setSelected((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]));
      setAnchor(k);
    } else {
      setSelected([k]);
      setAnchor(k);
    }
  };

  const remove = async (targets: typeof rows) => {
    if (targets.length === 0) return;
    const ok = (await confirm({
      tone: "danger",
      title: targets.length === 1 ? "Remover o comando?" : `Remover ${targets.length} comandos?`,
      message: <>{targets.length === 1 ? <><b>{targets[0].c}</b> deixa</> : <>Os {targets.length} comandos escolhidos deixam</>} de ser lembrado(s) neste computador. Isso não afeta os servidores.</>,
      confirmLabel: "Remover",
    })).ok;
    if (!ok) return;
    history.removeMany(targets.map((r) => ({ scope: r.scope, c: r.c })));
    setSelected([]);
  };

  const clearScope = async () => {
    if (scope === null) return;
    const n = history.size(scope);
    const ok = (await confirm({
      tone: "danger",
      title: "Apagar os comandos desta conexão?",
      message: <>Os <b>{n}</b> comandos lembrados de <b>{scopeName(scope, connections)}</b> serão apagados deste computador (os fixados também).</>,
      confirmLabel: "Apagar",
    })).ok;
    if (ok) { history.clear(scope); setSelected([]); setScope(null); }
  };

  const submitAdd = () => {
    const target = scope ?? addScope;
    if (!target) return setAddError("Escolha a conexão.");
    const err = history.addManual(target, addText);
    if (err) return setAddError(err);
    setAddText("");
    setAddError(null);
    setNote("Comando adicionado e fixado.");
  };

  const copyMenu = () => {
    if (selectedRows.length === 0) return;
    const r = copyBtn.current?.getBoundingClientRect();
    const targets = connections.filter((c) => !selectedRows.every((x) => x.scope === c.id));
    setMenu({
      x: r?.left ?? 0, y: (r?.bottom ?? 0) + 4,
      items: targets.length === 0 ? [{ label: "Nenhuma outra conexão", disabled: true, onSelect: () => undefined }] : targets.map((c) => ({
        label: c.name,
        onSelect: () => {
          const n = selectedRows.filter((x) => history.copyTo(x.scope, x.c, c.id)).length;
          setNote(`${n} ${n === 1 ? "comando copiado" : "comandos copiados"} para ${c.name}.`);
        },
      })),
    });
  };

  const modeNote =
    mode === "off" ? "O assistente está desligado: nada novo é lembrado (o que já existe continua aqui)."
    : mode === "session" ? "O assistente só lembra enquanto o aplicativo está aberto: nada disto é guardado em disco."
    : null;

  /** Exporta os comandos do filtro atual (uma conexão ou todas) num JSON. Só vão conexões que ainda existem. */
  const exportCommands = async () => {
    setNote(null);
    const text = buildCommandsExport(history.toData(), connections, scope);
    try {
      const path = await pick.saveFile({ defaultName: "comandos-lembrados.json", filters: [{ name: "SSH Remote (JSON)", extensions: ["json"] }], title: "Exportar comandos lembrados", purpose: "exportar" });
      if (!path) return;
      await api.saveTextFile(path, text);
      const n = Object.values(JSON.parse(text).history as Record<string, unknown[]>).reduce((t, l) => t + l.length, 0);
      setNote(`${n} ${n === 1 ? "comando exportado" : "comandos exportados"}. O arquivo é um texto sem criptografia: guarde-o com cuidado.`);
    } catch (raw) {
      const e = asCmdError(raw);
      setNote(`Falha ao exportar: ${e.kind === "message" ? e.message : e.kind}`);
    }
  };

  /** Importa de um JSON exportado: soma ao que existe, passa pelo mesmo filtro de segredos e casa conexões por id ou nome. */
  const importCommands = async () => {
    setNote(null);
    try {
      const path = await pick.openFile({ title: "Importar comandos lembrados", filters: [{ name: "SSH Remote (JSON)", extensions: ["json"] }, { name: "Todos os arquivos", extensions: [] }], purpose: "importar" });
      if (!path) return;
      const parsed = parseCommandsExport(await api.loadTextFile(path));
      if (typeof parsed === "string") { setNote(parsed); return; }
      const { history: mapped, skipped } = remapScopes(parsed, connections);
      const before = history.size();
      history.merge(mapped);
      const added = history.size() - before;
      setNote(`${added} ${added === 1 ? "comando novo" : "comandos novos"} importados${skipped.length ? `; sem conexão correspondente (ignorados): ${skipped.join(", ")}` : ""}.`);
    } catch (raw) {
      const e = asCmdError(raw);
      setNote(`Falha ao importar: ${e.kind === "message" ? e.message : e.kind}`);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal wide commands" role="dialog" aria-labelledby="cmds-title">
        <h3 id="cmds-title">Comandos lembrados</h3>
        {modeNote && <p className="hint cmds-mode">{modeNote}</p>}

        <div className="cmds-filters">
          <label>Conexão
            <select aria-label="Conexão" value={scope ?? ""} onChange={(e) => { setScope(e.target.value || null); setSelected([]); }}>
              <option value="">Todas ({total})</option>
              {filterOptions.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.count})</option>)}
            </select>
          </label>
          <label>Buscar
            <input aria-label="Buscar comando" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="parte do comando" />
          </label>
        </div>

        <div className="cmds-bar">
          <button type="button" aria-expanded={adding} onClick={() => { setAdding((a) => !a); setAddError(null); }}><Icon name="plus" size={13} /> Adicionar</button>
          <button type="button" disabled={!one} onClick={() => one && setEditing({ scope: one.scope, c: one.c })}><Icon name="edit" size={13} /> Editar</button>
          <button
            type="button" disabled={selectedRows.length === 0}
            onClick={() => { const pin = !selectedRows.every((r) => r.p); for (const r of selectedRows) history.setPinned(r.scope, r.c, pin); }}
          >
            {selectedRows.length > 0 && selectedRows.every((r) => r.p) ? "Soltar" : "Fixar"}
          </button>
          <button type="button" ref={copyBtn} disabled={selectedRows.length === 0} onClick={copyMenu}>Copiar para…</button>
          <button
            type="button" disabled={!one}
            onClick={() => {
              if (!one) return;
              const r = onCreateSnippet(one.c);
              setNote("error" in r ? r.error : `Snippet «${r.name}» criado (só cola no prompt; edite em Snippets para executar sozinho).`);
            }}
          >
            <Icon name="bolt" size={13} /> Criar snippet
          </button>
          <button type="button" className="danger" disabled={selectedRows.length === 0} onClick={() => void remove(selectedRows)}><Icon name="trash" size={13} /> Remover</button>
          <button type="button" onClick={() => void exportCommands()}>Exportar…</button>
          <button type="button" onClick={() => void importCommands()}>Importar…</button>
          {scope !== null && <button type="button" className="danger" onClick={() => void clearScope()}>Apagar todos desta conexão…</button>}
        </div>

        {adding && (
          <form className="cmds-add" onSubmit={(e) => { e.preventDefault(); submitAdd(); }}>
            {scope === null && (
              <select aria-label="Conexão do novo comando" value={addScope} onChange={(e) => setAddScope(e.target.value)}>
                <option value="">Escolha a conexão…</option>
                {connections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
            <input aria-label="Novo comando" autoFocus value={addText} onChange={(e) => { setAddText(e.target.value); setAddError(null); }} placeholder="systemctl status nginx" spellCheck={false} />
            <button type="submit" className="primary">Adicionar e fixar</button>
            {addError && <p className="error" role="alert">{addError}</p>}
          </form>
        )}
        {note && <p className="hint cmds-note" role="status">{note}</p>}

        <div className="cmds-list" role="grid" aria-label="Comandos lembrados" tabIndex={0}>
          <div className={"cmds-row head" + (scope === null ? " with-scope" : "")} role="row">
            <span role="columnheader" aria-label="Fixado" />
            <span role="columnheader">Comando</span>
            {scope === null && <span role="columnheader">Conexão</span>}
            <span role="columnheader">Usos</span>
            <span role="columnheader">Último uso</span>
          </div>
          {rows.length === 0 && (
            <p className="hint cmds-empty">{total === 0 ? "Nenhum comando lembrado ainda. Eles aparecem aqui conforme você os digita nas sessões." : "Nada encontrado com esse filtro."}</p>
          )}
          {rows.map((r) => {
            const k = rowKey(r.scope, r.c);
            return (
              <div
                key={k} role="row" aria-selected={selected.includes(k)} data-command={r.c}
                className={"cmds-row" + (selected.includes(k) ? " on" : "") + (scope === null ? " with-scope" : "")}
                onClick={(e) => click(e, k)} onDoubleClick={() => setEditing({ scope: r.scope, c: r.c })}
              >
                <span role="gridcell">
                  <button
                    type="button" className={"pin" + (r.p ? " on" : "")} aria-pressed={!!r.p} aria-label={r.p ? `Soltar ${r.c}` : `Fixar ${r.c}`}
                    title={r.p ? "Fixado: aparece primeiro nas sugestões e nunca sai pelo limite" : "Fixar"}
                    onClick={(e) => { e.stopPropagation(); history.setPinned(r.scope, r.c, !r.p); }}
                  >
                    <Icon name="pin" size={13} />
                  </button>
                </span>
                <span role="gridcell" className="cmd-text" title={r.c}>{r.c}</span>
                {scope === null && <span role="gridcell" className="cmd-scope">{scopeName(r.scope, connections)}</span>}
                <span role="gridcell" className="cmd-n">{r.n}</span>
                <span role="gridcell" className="cmd-t" title={r.t ? new Date(r.t).toLocaleString("pt-BR") : ""}>{relativeTime(r.t)}</span>
              </div>
            );
          })}
        </div>

        <div className="actions">
          <span className="hint">{rows.length === total ? `${total} ${total === 1 ? "comando" : "comandos"}` : `${rows.length} de ${total}`}</span>
          <button type="button" className="primary" onClick={onClose}>Fechar</button>
        </div>

        {editing && (
          <NameDialog
            title="Editar comando" label="Comando" initial={editing.c} confirmLabel="Salvar"
            validate={(v) => { const t = v.replace(/\s+$/, ""); const reason = t === editing.c ? null : rejectReason(t); return reason ? rejectMessage(reason) : null; }}
            onSubmit={(v) => { const err = history.edit(editing.scope, editing.c, v); setEditing(null); if (err) setNote(err); else setSelected([]); }}
            onCancel={() => setEditing(null)}
          />
        )}
        {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
      </div>
    </div>
  );
}

