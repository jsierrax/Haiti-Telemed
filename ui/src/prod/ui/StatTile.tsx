/** One figure: a small label, a large number in the data font, and an optional note. */
export default function StatTile({
  label,
  value,
  note,
  testId,
}: {
  label: string;
  value: string;
  note?: string;
  testId?: string;
}) {
  return (
    <div className="stat">
      <dt className="stat__label">{label}</dt>
      <dd className="stat__value" data-testid={testId}>
        {value}
      </dd>
      {note && <dd className="stat__note">{note}</dd>}
    </div>
  );
}
