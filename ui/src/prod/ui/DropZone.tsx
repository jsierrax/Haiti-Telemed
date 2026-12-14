import { type DragEvent, useState } from "react";

/**
 * Opening a file by dropping it here or choosing it: a real file input inside a label, so the
 * keyboard and screen readers use it like any other.
 */
export default function DropZone({
  label,
  hint,
  accept,
  onFile,
  disabled = false,
}: {
  label: string;
  hint: string;
  accept: string;
  onFile: (file: File) => void;
  disabled?: boolean;
}) {
  const [over, setOver] = useState(false);
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const file = e.dataTransfer.files[0];
    if (file && !disabled) onFile(file);
  };
  return (
    <label
      className={`drop-zone${over ? " drop-zone--over" : ""}${disabled ? " drop-zone--disabled" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <span className="drop-zone__label">{label}</span>
      <span className="hint">{hint}</span>
      <input
        type="file"
        accept={accept}
        className="visually-hidden"
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onFile(file);
          e.target.value = "";
        }}
      />
    </label>
  );
}
