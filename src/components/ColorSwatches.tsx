import { COLOR_NONE, PALETTE } from "../lib/colors";

interface Props {
  value: string | null | undefined;
  onPick: (id: string | null) => void;
  /** Sem cor própria: herda da pasta (se houver). */
  inheritLabel?: string;
  /** Sem cor de jeito nenhum: não herda. */
  noneLabel?: string;
}

/** Fileira de bolinhas da paleta + Herdar + Nenhuma. Usada no diálogo e no menu de contexto. */
export function ColorSwatches({ value, onPick, inheritLabel = "Herdar", noneLabel = "Nenhuma" }: Props) {
  const inherit = !value;
  const none = value === COLOR_NONE;
  return (
    <div className="swatches" role="radiogroup" aria-label="Cor">
      <button
        type="button" role="radio" aria-checked={inherit} aria-label={inheritLabel} title={inheritLabel}
        className={"swatch inherit" + (inherit ? " on" : "")} onClick={() => onPick(null)}
      />
      <button
        type="button" role="radio" aria-checked={none} aria-label={noneLabel} title={noneLabel}
        className={"swatch none" + (none ? " on" : "")} onClick={() => onPick(COLOR_NONE)}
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
