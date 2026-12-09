import { notFound, redirect } from "next/navigation";
import { playerPath } from "@/lib/riot-id";
import { serverApi } from "@/lib/server-api";

// Old links by account ID: sends them to the player's Riot ID URL.
export default async function DashboardRedirect({
  params,
}: {
  params: Promise<{ accountId: string }>;
}) {
  const { accountId } = await params;
  const account = await serverApi.getAccount(accountId);
  if (!account) notFound();

  redirect(playerPath(account.region, account));
}
