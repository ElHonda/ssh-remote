import { useCallback, useMemo, useRef, useState } from "react";
import { DEFAULT_SORT, isTypeAheadKey, nextSort, parseSort, sortEntries, typeAheadIndex, type SortKey, type SortState } from "./file-list";
import type { SftpEntry } from "./sftp";

const SORT_STORAGE = "sshr.file-sort";
/** Quanto tempo sem digitar recomeça a busca por digitação. */
const TYPE_AHEAD_MS = 900;

/** Ordenação das colunas (lembrada entre aberturas) e a lista já filtrada e ordenada. */
export function useSortedEntries(entries: readonly SftpEntry[], showHidden: boolean) {
  const [sort, setSortState] = useState<SortState>(() => {
    try { return parseSort(localStorage.getItem(SORT_STORAGE)); } catch { return DEFAULT_SORT; }
  });
  const toggleSort = useCallback((key: SortKey) => {
    setSortState((cur) => {
      const next = nextSort(cur, key);
      try { localStorage.setItem(SORT_STORAGE, JSON.stringify(next)); } catch { /* sem armazenamento: vale só nesta abertura */ }
      return next;
    });
  }, []);
  const visible = useMemo(
    () => sortEntries(showHidden ? entries : entries.filter((e) => !e.name.startsWith(".")), sort),
    [entries, showHidden, sort],
  );
  return { visible, sort, toggleSort };
}

/**
 * Busca por digitação na lista: digitar «mus» seleciona o primeiro item que começa assim. `onKey` devolve
 * true quando tratou a tecla. O texto some depois de uma pausa; Esc limpa.
 */
export function useTypeAhead(
  visible: readonly SftpEntry[],
  selected: readonly string[],
  select: (name: string) => void,
  listRef: React.RefObject<HTMLElement | null>,
) {
  const buffer = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  return useCallback((e: React.KeyboardEvent): boolean => {
    if (e.key === "Escape" && buffer.current !== "") { buffer.current = ""; return true; }
    if (!isTypeAheadKey(e.nativeEvent, buffer.current)) return false;
    buffer.current += e.key;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { buffer.current = ""; }, TYPE_AHEAD_MS);
    const names = visible.map((v) => v.name);
    const current = selected.length ? names.indexOf(selected[selected.length - 1]) : -1;
    const i = typeAheadIndex(names, buffer.current, current);
    if (i >= 0) {
      select(names[i]);
      const row = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-name]") ?? [])].find((r) => r.dataset.name === names[i]);
      row?.scrollIntoView({ block: "nearest" });
    }
    return true; // a tecla é da busca, mesmo sem achar (não dispara outros atalhos)
  }, [visible, selected, select, listRef]);
}
