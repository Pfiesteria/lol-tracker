// A game's result for one player, and how it's labelled.
export type Result = "win" | "loss" | "remake";

export function resultOf({
  win,
  remake,
}: {
  win: boolean;
  remake: boolean;
}): Result {
  if (remake) return "remake";
  return win ? "win" : "loss";
}

export const RESULT_LABEL: Record<Result, string> = {
  win: "Victory",
  loss: "Defeat",
  remake: "Remake",
};
