// A labelled figure in a tile.
export function Stat({
  label,
  value,
  detail,
  accent = false,
}: {
  label: string;
  value: string;
  // A smaller note after the value, e.g. "6.7 / min".
  detail?: string;
  accent?: boolean;
}) {
  return (
    <div className="rounded-xl bg-raised px-4 py-3">
      <dt className="text-xs text-rose">{label}</dt>
      <dd
        className={`mt-1 text-lg font-semibold ${accent ? "text-blush" : ""}`}
      >
        {value}
        {detail && (
          <span className="ml-1.5 text-[13px] font-normal text-rose">
            {detail}
          </span>
        )}
      </dd>
    </div>
  );
}
