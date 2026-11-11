import { PALETTE } from "../lib/colors";

interface Props {
  value: string | null | undefined;
  onPick: (id: string | null) => void;
  /** Sem cor própria: "Nenhuma" (herda da pasta, se houver). */
  noneLabel?: string;
}

/** Fileira de bolinhas da paleta + "Nenhuma". Usada no diálogo e no menu de contexto. */
export function ColorSwatches({ value, onPick, noneLabel = "Nenhuma" }: Props) {
  return (
    <div className="swatches" role="radiogroup" aria-label="Cor">
      <button
        type="button" role="radio" aria-checked={!value} aria-label={noneLabel} title={noneLabel}
        className={"swatch none" + (!value ? " on" : "")} onClick={() => onPick(null)}
      />
      {PALETTE.map((p) => (
        <button
          key={p.id} type="button" role="radio" aria-checked={value === p.id} aria-label={p.label} title={p.label}
          className={"swatch" + (value === p.id ? " on" : "")} style={{ background: p.hex }}
          onClick={() => onPick(p.id)}
        />
      ))}
    </div>
  );
}
