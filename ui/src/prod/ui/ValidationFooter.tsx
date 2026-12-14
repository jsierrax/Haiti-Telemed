/** Under a form or a code: "✓ Valid visit · 13 values" or "✕ Not a request code", as you type. */
export default function ValidationFooter({
  ok,
  text,
  aside,
}: {
  ok: boolean | null;
  text: string;
  aside?: string;
}) {
  const kind = ok === null ? "neutral" : ok ? "ok" : "error";
  return (
    <div className={`validation validation--${kind}`} role="status">
      <span>
        {ok !== null && <span aria-hidden="true">{ok ? "✓ " : "✕ "}</span>}
        {text}
      </span>
      {aside && <span className="validation__aside">{aside}</span>}
    </div>
  );
}
