interface Props {
  checked: boolean;
  onChange: (v: boolean) => void;
  title?: string;
}

/** "Herdar da pasta": liga/desliga o uso do valor definido pela pasta mais próxima. */
export function InheritToggle({ checked, onChange, title = "Usar o valor definido pela pasta" }: Props) {
  return (
    <label className="inh" title={title}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      Herdar da pasta
    </label>
  );
}
