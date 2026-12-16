import { Fragment } from "react";
import type { SortKey, SortState } from "../lib/file-list";

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: "name", label: "Nome" },
  { key: "size", label: "Tamanho" },
  { key: "modified", label: "Modificado" },
  { key: "mode", label: "Permissões" },
];

/** Cabeçalho da lista de arquivos: cada coluna é um botão que ordena (de novo inverte a direção). */
export function SortHeader({ sort, onSort, columns }: { sort: SortState; onSort: (key: SortKey) => void; /** Quais colunas mostrar (padrão: todas). */ columns?: readonly SortKey[] }) {
  return (
    <div className="sftp-row head" role="row">
      {COLUMNS.filter((c) => !columns || columns.includes(c.key)).map((c) => {
        const on = sort.key === c.key;
        return (
          <Fragment key={c.key}>
            <span role="columnheader" aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
              <button type="button" className={"sort-btn" + (on ? " on" : "")} onClick={() => onSort(c.key)} title={`Ordenar por ${c.label.toLowerCase()}`}>
                {c.label}{on && <i aria-hidden="true">{sort.dir === "asc" ? "▲" : "▼"}</i>}
              </button>
            </span>
          </Fragment>
        );
      })}
    </div>
  );
}
