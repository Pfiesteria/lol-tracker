import { RESULT_LABEL, type Result } from "@/lib/results";

// "Victory", "Defeat" or "Remake" as a small pill. A win is filled; the
// label, not only the colour, carries the result.
export function ResultChip({ result }: { result: Result }) {
  const style = {
    win: "border-blush bg-blush text-surface",
    loss: "border-rose text-rose",
    remake: "border-dashed border-rose text-remake-ink",
  }[result];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-px text-xs font-bold whitespace-nowrap ${style}`}
    >
      {RESULT_LABEL[result]}
    </span>
  );
}
