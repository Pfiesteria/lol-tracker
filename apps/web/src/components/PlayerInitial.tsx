// A player's first letter in a tile, standing in for a profile icon (the
// app doesn't store those).
export function PlayerInitial({
  name,
  size,
}: {
  name: string;
  size: "md" | "lg";
}) {
  const letter = [...name.trim()][0]?.toUpperCase() ?? "?";
  const box =
    size === "lg"
      ? "size-18 rounded-2xl text-[30px]"
      : "size-11 rounded-xl text-lg";
  return (
    <span
      aria-hidden="true"
      className={`flex flex-none items-center justify-center border-2 border-plum bg-deep font-display font-bold text-blush ${box}`}
    >
      {letter}
    </span>
  );
}
