import { useEffect, useState } from "react";
import { formatMode, formatOctal, parseOctal, toggleBit } from "../lib/sftp";

interface Props {
  /** Nomes dos itens afetados (para o título). */
  names: string[];
  /** Permissões atuais (do primeiro item; null = desconhecidas). */
  initial: number | null;
  /** Há pasta entre os itens: oferece aplicar a tudo o que há dentro. */
  hasDir: boolean;
  onSubmit: (mode: number, recursive: boolean) => void;
  onCancel: () => void;
}

const ROWS: { label: string; bits: [number, number, number] }[] = [
  { label: "Dono", bits: [0o400, 0o200, 0o100] },
  { label: "Grupo", bits: [0o040, 0o020, 0o010] },
  { label: "Outros", bits: [0o004, 0o002, 0o001] },
];
const COLS = ["Ler", "Escrever", "Executar"];

/** Diálogo «Permissões»: caixas rwx por dono/grupo/outros, valor octal e, em pastas, «aplicar a tudo dentro». */
export function PermissionsDialog({ names, initial, hasDir, onSubmit, onCancel }: Props) {
  const [mode, setMode] = useState((initial ?? 0o644) & 0o7777);
  const [text, setText] = useState(formatOctal((initial ?? 0o644) & 0o7777));
  const [recursive, setRecursive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onCancel]);

  const apply = (m: number) => { setMode(m); setText(formatOctal(m)); setError(null); };
  const title = names.length === 1 ? `Permissões de ${names[0]}` : `Permissões de ${names.length} itens`;
  return (
    <div className="modal-backdrop">
      <form
        className="modal perms" role="dialog" aria-label="Permissões"
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = parseOctal(text);
          if (parsed === null) return setError("Use 3 ou 4 dígitos de 0 a 7 (ex.: 644 ou 755).");
          onSubmit(parsed, recursive);
        }}
      >
        <h3>{title}</h3>
        <table className="perm-grid" aria-label="Permissões por classe">
          <thead><tr><th />{COLS.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {ROWS.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {r.bits.map((bit, i) => (
                  <td key={bit}>
                    <input type="checkbox" aria-label={`${r.label}: ${COLS[i].toLowerCase()}`} checked={(mode & bit) !== 0} onChange={() => apply(toggleBit(mode, bit))} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <label>Valor octal
          <input
            aria-label="Valor octal" value={text} maxLength={4} inputMode="numeric" spellCheck={false}
            onChange={(e) => { setText(e.target.value); const p = parseOctal(e.target.value); if (p !== null) { setMode(p); setError(null); } }}
          />
        </label>
        <p className="hint mono" aria-live="polite">{formatMode(mode)}</p>
        {hasDir && (
          <label className="check">
            <input type="checkbox" checked={recursive} onChange={(e) => setRecursive(e.target.checked)} />
            Aplicar também a tudo o que há dentro das pastas
          </label>
        )}
        {recursive && <p className="hint">Os <b>arquivos</b> de dentro receberão as <b>mesmas</b> permissões da pasta (inclusive o «executar»). Links simbólicos não são alterados.</p>}
        {error && <p className="error">{error}</p>}
        <div className="actions">
          <button type="button" onClick={onCancel}>Cancelar</button>
          <button type="submit" className="primary">Aplicar</button>
        </div>
      </form>
    </div>
  );
}
