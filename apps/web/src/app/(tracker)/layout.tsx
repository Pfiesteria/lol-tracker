import { StaticDataProvider } from "@/components/static-data";
import { getStaticData } from "@/lib/static-data";

// The home, player and match pages: they show champion, item, spell and
// rune names and icons, loaded here on the server and cached for a day.
export default async function TrackerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const data = await getStaticData();
  return <StaticDataProvider data={data}>{children}</StaticDataProvider>;
}
