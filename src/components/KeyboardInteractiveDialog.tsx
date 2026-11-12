import { useEffect, useState } from "react";
import type { PromptRequest } from "../types";
import { Icon } from "./Icon";

interface Props {
  request: PromptRequest;
  onSubmit: (answers: string[]) => void;
  onCancel: () => void;
}

/** Rótulo legível do campo: o servidor manda algo como "Verification code: ". */
export const promptLabel = (p: string): string => p.trim().replace(/[:：]\s*$/, "") || "Resposta";

/**
 * Perguntas do servidor na autenticação interativa (senha, código do 2FA…). Campos de senha ficam
 * ocultos; códigos de uso único (o servidor marca "echo") aparecem. A confirmação nunca fica
 * desabilitada por um campo vazio: alguns servidores aceitam resposta vazia.
 */
export function KeyboardInteractiveDialog({ request, onSubmit, onCancel }: Props) {
  const [answers, setAnswers] = useState<string[]>(() => request.prompts.map(() => ""));
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);

  const title = request.name.trim() || "Autenticação adicional";
  return (
    <div className="modal-backdrop">
      <form className="modal confirm default" role="dialog" aria-labelledby="ki-title" onSubmit={(e) => { e.preventDefault(); onSubmit(answers); }}>
        <div className="confirm-head">
          <span className="confirm-icon" aria-hidden="true"><Icon name="key" size={20} /></span>
          <div className="confirm-text">
            <h3 id="ki-title">{title}</h3>
            <p className="confirm-msg">
              O servidor <b>{request.host}</b> pede mais dados para entrar como <b>{request.user}</b>.
            </p>
            {request.instructions.trim() && <p className="ki-instructions">{request.instructions.trim()}</p>}
          </div>
        </div>
        {request.prompts.map((p, i) => (
          <label key={i} className="ki-field">
            {promptLabel(p.prompt)}
            <input
              type={p.echo ? "text" : "password"} autoFocus={i === 0} autoComplete="off" spellCheck={false}
              inputMode={p.echo ? "numeric" : undefined}
              value={answers[i]} onChange={(e) => setAnswers((a) => a.map((v, j) => (j === i ? e.target.value : v)))}
            />
          </label>
        ))}
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="primary">Enviar</button>
        </div>
      </form>
    </div>
  );
}
