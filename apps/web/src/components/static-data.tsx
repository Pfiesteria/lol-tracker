"use client";

import { createContext, useContext } from "react";
import { EMPTY_STATIC_DATA, type StaticData } from "@/lib/static-data";

const StaticDataContext = createContext<StaticData>(EMPTY_STATIC_DATA);

// Makes the game data loaded on the server (lib/static-data.ts) available
// to client components.
export function StaticDataProvider({
  data,
  children,
}: {
  data: StaticData;
  children: React.ReactNode;
}) {
  return (
    <StaticDataContext.Provider value={data}>
      {children}
    </StaticDataContext.Provider>
  );
}

export function useStaticData(): StaticData {
  return useContext(StaticDataContext);
}
