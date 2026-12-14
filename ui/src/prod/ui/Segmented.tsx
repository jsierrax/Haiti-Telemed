export type SegmentedOption<T extends string> = {
  readonly value: T;
  readonly label: string;
  /** A short line under the choice, such as what it means for privacy. */
  readonly hint?: string;
  readonly disabled?: boolean;
};

/**
 * A short choice as a segmented control, built on real radio buttons: the browser gives it the
 * arrow keys, and screen readers announce one choice among several.
 */
export default function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  name,
}: {
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (v: T) => void;
  name: string;
}) {
  const selected = options.find((o) => o.value === value);
  return (
    <fieldset className="segmented-wrap">
      <legend className="label">{label}</legend>
      <div className="segmented">
        {options.map((o) => (
          <label
            key={o.value}
            className={`segmented__option${o.disabled ? " segmented__option--disabled" : ""}`}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={o.value === value}
              disabled={o.disabled}
              className="segmented__input"
              onChange={() => onChange(o.value)}
            />
            {o.label}
          </label>
        ))}
      </div>
      {selected?.hint && <p className="hint segmented__hint">{selected.hint}</p>}
    </fieldset>
  );
}
