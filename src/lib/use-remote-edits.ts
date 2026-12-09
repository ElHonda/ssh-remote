import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { errorText } from "./sftp-open";

export interface RemoteEdit {
  id: string;
  name: string;
  /** O arquivo local foi alterado depois do último download/envio. */
  changed: boolean;
  busy: boolean;
  /** Último resultado (enviado, erro…). */
  note: string | null;
}

/** O servidor mudou o arquivo desde que foi aberto (mensagem do backend). */
export const isRemoteChanged = (message: string): boolean => message.includes("mudou no servidor");

/**
 * Arquivos remotos abertos para edição: baixa e abre no editor do sistema (`edit`), acompanha se o arquivo
 * local mudou (`changed`) e envia de volta só quando o usuário pede (`save`). `epId` é a sessão SFTP.
 */
export function useRemoteEdits(
  epId: () => string | null,
  confirmForce: (name: string) => Promise<boolean>,
) {
  const [edits, setEdits] = useState<RemoteEdit[]>([]);
  const ref = useRef<RemoteEdit[]>([]);
  ref.current = edits;
  const patch = useCallback((id: string, p: Partial<RemoteEdit>) => setEdits((l) => l.map((e) => (e.id === id ? { ...e, ...p } : e))), []);

  // Enquanto há edições, confere a cada instante se o arquivo local mudou (leitura barata, sem rede).
  useEffect(() => {
    if (edits.length === 0) return;
    const t = setInterval(() => {
      for (const e of ref.current) {
        void api.sftpEditStatus(e.id).then((s) => { if (s.changed !== e.changed) patch(e.id, { changed: s.changed }); }).catch(() => undefined);
      }
    }, 1500);
    return () => clearInterval(t);
  }, [edits.length, patch]);

  // Ao fechar o painel, apaga as cópias sem alterações; as com alterações ficam (o app limpa as antigas ao abrir).
  useEffect(() => () => {
    for (const e of ref.current) if (!e.changed) void api.sftpEditClose(e.id);
  }, []);

  const edit = useCallback(async (dir: string, name: string): Promise<string | null> => {
    const ep = epId();
    if (!ep) return "Sem conexão.";
    try {
      const info = await api.sftpEditOpen(ep, dir, name);
      setEdits((l) => [...l.filter((x) => x.name !== info.name), { id: info.edit_id, name: info.name, changed: false, busy: false, note: null }]);
      return null;
    } catch (e) {
      return errorText(e);
    }
  }, [epId]);

  const save = useCallback(async (id: string) => {
    const e = ref.current.find((x) => x.id === id);
    if (!e) return;
    patch(id, { busy: true, note: null });
    const run = async (force: boolean) => {
      await api.sftpEditSave(id, force);
      const s = await api.sftpEditStatus(id);
      patch(id, { busy: false, changed: s.changed, note: "Enviado ao servidor." });
    };
    try {
      await run(false);
    } catch (err) {
      const message = errorText(err);
      if (isRemoteChanged(message) && (await confirmForce(e.name))) {
        try { await run(true); return; } catch (err2) { patch(id, { busy: false, note: errorText(err2) }); return; }
      }
      patch(id, { busy: false, note: isRemoteChanged(message) ? "Não enviado: o arquivo mudou no servidor." : message });
    }
  }, [confirmForce, patch]);

  const discard = useCallback((id: string) => {
    void api.sftpEditClose(id);
    setEdits((l) => l.filter((e) => e.id !== id));
  }, []);

  return { edits, edit, save, discard };
}
