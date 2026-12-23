import { useMemo } from "react";
import { Tree, type NodeApi, type NodeRendererProps } from "react-arborist";
import type { Effective, Node } from "../types";
import { Icon } from "./Icon";
import { endTreeDrag, startTreeDrag } from "../lib/tree-drag";
import type { NodeColor } from "../lib/colors";

type Item = { id: string; name: string; node: Node; children?: Item[] };

const toItems = (nodes: Node[]): Item[] =>
  nodes.map((n) => ({
    id: n.id,
    name: n.name,
    node: n,
    children: n.kind === "folder" ? toItems(n.children) : undefined,
  }));

export interface RowActions {
  onOpen: (node: Node) => void;
  onTest: (node: Node) => void;
  onEdit: (node: Node) => void;
  onDuplicate: (node: Node) => void;
  onDelete: (node: Node) => void;
  /** Botão direito na linha (x, y = posição do ponteiro). */
  onMenu: (node: Node, x: number, y: number) => void;
}

function makeRow(actions: RowActions, effective: Record<string, Effective>, colors: Record<string, NodeColor>) {
  return function Row({ node, style, dragHandle }: NodeRendererProps<Item>) {
    const n = node.data.node;
    const stop = (fn: (n: Node) => void) => (e: React.MouseEvent) => {
      e.stopPropagation();
      fn(n);
    };
    const color = colors[n.id];
    return (
      <div
        style={color ? { ...style, ["--node-color" as string]: color.hex } : style}
        ref={dragHandle}
        className={"row" + (node.isSelected ? " sel" : "") + (color ? " colored" : "") + (color?.inherited ? " inherited" : "")}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); actions.onMenu(n, e.clientX, e.clientY); }}
        onDoubleClick={() => actions.onOpen(n)}
        onDragStart={(e) => startTreeDrag(e, n.id)}
        onDragEnd={endTreeDrag}
      >
        <span className={"caret" + (node.isOpen ? " open" : "") + (n.kind === "connection" ? " hidden" : "")}
          onClick={(e) => { e.stopPropagation(); node.toggle(); }}>
          <Icon name="chevron" size={12} />
        </span>
        <span className={"kind " + n.kind}>
          <Icon name={n.kind === "folder" ? (node.isOpen ? "folderOpen" : "folder") : "terminal"} size={15} />
        </span>
        <span className="name" title={n.kind === "connection" ? `${effective[n.id]?.user.value ?? n.user}@${effective[n.id]?.host?.value ?? n.host}:${effective[n.id]?.port.value ?? n.port}` : n.name}>{n.name}</span>
        {n.kind === "connection" && n.protocol === "wsl" && <span className="badge" title="Distribuição do WSL neste computador">WSL</span>}
        {n.kind === "connection" && n.protocol === "ssh1" && <span className="badge" title="SSH-1 não é suportado">v1</span>}
        <span className="row-actions">
          <button title={n.kind === "folder" ? "Abrir todas" : "Conectar"} onClick={stop(actions.onOpen)}><Icon name="play" size={13} /></button>
          {n.kind === "connection" && <button title="Testar (só autentica)" onClick={stop(actions.onTest)}><Icon name="check" size={13} /></button>}
          <button title="Duplicar" onClick={stop(actions.onDuplicate)}><Icon name="copy" size={13} /></button>
          <button title="Editar" onClick={stop(actions.onEdit)}><Icon name="edit" size={13} /></button>
          <button title="Excluir" className="danger" onClick={stop(actions.onDelete)}><Icon name="trash" size={13} /></button>
        </span>
      </div>
    );
  };
}

interface Props extends RowActions {
  nodes: Node[];
  height: number;
  search: string;
  /** Valores efetivos (com herança) para o tooltip; vazio até o backend responder. */
  effective: Record<string, Effective>;
  /** Cor exibida por nó (própria ou herdada da pasta). */
  colors: Record<string, NodeColor>;
  onSelect: (id: string | null) => void;
  onMove: (id: string, parentId: string | null, index: number) => void;
}

const matches = (node: NodeApi<Item>, term: string) =>
  node.data.name.toLowerCase().includes(term.toLowerCase()) ||
  (node.data.node.kind === "connection" && node.data.node.host.toLowerCase().includes(term.toLowerCase()));

export function ConnectionTree({ nodes, height, search, effective, colors, onSelect, onMove, onOpen, onTest, onEdit, onDuplicate, onDelete, onMenu }: Props) {
  const Row = useMemo(() => makeRow({ onOpen, onTest, onEdit, onDuplicate, onDelete, onMenu }, effective, colors), [onOpen, onTest, onEdit, onDuplicate, onDelete, onMenu, effective, colors]);
  return (
    <Tree<Item>
      data={toItems(nodes)}
      width="100%"
      height={height}
      rowHeight={32}
      indent={14}
      padding={4}
      openByDefault
      disableEdit
      searchTerm={search}
      searchMatch={matches}
      onSelect={(sel) => onSelect(sel[0]?.id ?? null)}
      onMove={({ dragIds, parentId, index }) => dragIds.forEach((id) => onMove(id, parentId, index))}
    >
      {Row}
    </Tree>
  );
}
