import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { KeyboardInteractiveDialog } from "../components/KeyboardInteractiveDialog";
import type { PromptRequest } from "../types";

/** Pergunta do servidor ao usuário. `null` = cancelou. `signal` cancela sozinha (ex.: a aba foi fechada). */
export type AskPrompt = (request: PromptRequest, signal?: AbortSignal) => Promise<string[] | null>;

const PromptContext = createContext<AskPrompt>(() => Promise.resolve(null));
export const useAskPrompt = () => useContext(PromptContext);

interface Pending {
  request: PromptRequest;
  resolve: (a: string[] | null) => void;
}

/** Mostra as perguntas do servidor (uma por vez, em fila) e devolve o que o usuário respondeu. */
export function PromptProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Pending | null>(null);
  const queue = useRef<Pending[]>([]);

  const finish = useCallback((p: Pending, answers: string[] | null) => {
    p.resolve(answers);
    setCurrent((cur) => (cur === p ? queue.current.shift() ?? null : cur));
  }, []);

  const ask = useCallback<AskPrompt>((request, signal) => new Promise<string[] | null>((resolve) => {
    if (signal?.aborted) { resolve(null); return; }
    const item: Pending = { request, resolve };
    // Cancelamento externo: some da tela (ou da fila) e responde "cancelou".
    signal?.addEventListener("abort", () => {
      queue.current = queue.current.filter((q) => q !== item);
      finish(item, null);
    }, { once: true });
    setCurrent((cur) => {
      if (cur) { queue.current.push(item); return cur; }
      return item;
    });
  }), [finish]);

  return (
    <PromptContext.Provider value={ask}>
      {children}
      {current && <KeyboardInteractiveDialog key={current.request.id} request={current.request} onSubmit={(a) => finish(current, a)} onCancel={() => finish(current, null)} />}
    </PromptContext.Provider>
  );
}
