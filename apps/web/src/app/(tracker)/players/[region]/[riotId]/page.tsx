import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PlayerView } from "@/components/player/PlayerView";
import { formatRiotId, isRegion, parseRiotIdSlug } from "@/lib/riot-id";

type Props = { params: Promise<{ region: string; riotId: string }> };

async function readParams(params: Props["params"]) {
  const { region, riotId } = await params;
  const id = parseRiotIdSlug(riotId);
  return isRegion(region) && id ? { region, riotId: id } : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const parsed = await readParams(params);
  return {
    title: parsed
      ? `${formatRiotId(parsed.riotId)} · LoL Tracker`
      : "Player not found · LoL Tracker",
  };
}

// /players/<region>/<Name>-<TAG>
export default async function PlayerPage({ params }: Props) {
  const parsed = await readParams(params);
  if (!parsed) notFound();
  return <PlayerView region={parsed.region} riotId={parsed.riotId} />;
}
