import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { FilePickerDialog } from "../components/FilePickerDialog";
import type { PickKind, PickOptions } from "./file-picker";

export interface Picker {
  /** Um arquivo; null = cancelou. */
  openFile: (o: PickOptions) => Promise<string | null>;
  /** Vários arquivos; null = cancelou. */
  openFiles: (o: PickOptions) => Promise<string[] | null>;
  /** Uma pasta; null = cancelou. */
  openDir: (o: PickOptions) => Promise<string | null>;
  /** O caminho de um arquivo a gravar (pergunta antes de substituir um que existe); null = cancelou. */
  saveFile: (o: PickOptions) => Promise<string | null>;
}

const none: Picker = {
  openFile: async () => null, openFiles: async () => null, openDir: async () => null, saveFile: async () => null,
};
const PickerContext = createContext<Picker>(none);

/** `const pick = usePicker(); const path = await pick.openFile({ title: "…" })`. */
export const usePicker = () => useContext(PickerContext);

interface Pending { kind: PickKind; options: PickOptions; resolve: (r: string[] | null) => void }

export function PickerProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Pending | null>(null);
  const ref = useRef<Pending | null>(null);
  ref.current = current;

  const ask = useCallback((kind: PickKind, options: PickOptions) => new Promise<string[] | null>((resolve) => {
    ref.current?.resolve(null); // um seletor novo cancela o anterior
    setCurrent({ kind, options, resolve });
  }), []);

  const api = useRef<Picker>({
    openFile: async (o) => (await ask("file", o))?.[0] ?? null,
    openFiles: (o) => ask("files", o),
    openDir: async (o) => (await ask("dir", o))?.[0] ?? null,
    saveFile: async (o) => (await ask("save", o))?.[0] ?? null,
  });

  return (
    <PickerContext.Provider value={api.current}>
      {children}
      {current && (
        <FilePickerDialog
          key={current.options.title + current.kind} kind={current.kind} {...current.options}
          onDone={(r) => { current.resolve(r); setCurrent(null); }}
        />
      )}
    </PickerContext.Provider>
  );
}
