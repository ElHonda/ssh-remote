import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog, type ConfirmOptions, type ConfirmResult } from "../components/ConfirmDialog";

export type Confirm = (options: ConfirmOptions) => Promise<ConfirmResult>;

const ConfirmContext = createContext<Confirm>(() => Promise.resolve({ ok: false, checked: false }));

/** `const confirm = useConfirm(); if ((await confirm({...})).ok) …`. Várias chamadas simultâneas entram em fila. */
export const useConfirm = () => useContext(ConfirmContext);

interface Pending {
  options: ConfirmOptions;
  resolve: (r: ConfirmResult) => void;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Pending | null>(null);
  const queue = useRef<Pending[]>([]);

  const next = useCallback(() => setCurrent(queue.current.shift() ?? null), []);

  const confirm = useCallback<Confirm>((options) => new Promise<ConfirmResult>((resolve) => {
    const item = { options, resolve };
    // Já há um diálogo aberto: espera a vez em vez de empilhar ou sobrescrever.
    setCurrent((cur) => {
      if (cur) { queue.current.push(item); return cur; }
      return item;
    });
  }), []);

  const onResult = useCallback((r: ConfirmResult) => {
    current?.resolve(r);
    next();
  }, [current, next]);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {current && <ConfirmDialog key={queue.current.length + (current.options.title)} {...current.options} onResult={onResult} />}
    </ConfirmContext.Provider>
  );
}
