import type { FilesMode } from "../lib/files-view";

const OPTIONS: { id: FilesMode; label: string; title: string }[] = [
  { id: "simple", label: "Lista", title: "Uma lista dos arquivos da conexão, com enviar e baixar" },
  { id: "dual", label: "Dois painéis", title: "Este computador e servidores lado a lado, copiando entre eles (estilo WinSCP)" },
];

/** Troca a visão do painel de arquivos (a conexão e a aba são as mesmas). */
export function FilesViewSwitch({ mode, onChange }: { mode: FilesMode; onChange: (m: FilesMode) => void }) {
  return (
    <div className="seg files-view" role="radiogroup" aria-label="Visão dos arquivos">
      {OPTIONS.map((o) => (
        <button
          key={o.id} type="button" role="radio" aria-checked={mode === o.id} title={o.title}
          className={mode === o.id ? "on" : ""} onClick={() => mode !== o.id && onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
