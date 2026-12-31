import { createContext, useContext, useRef, type ReactNode } from "react";
import type { SearchSnapshot } from "./types";
import type { BatchSnapshot } from "./useBatchSearch";
import type { BookCheck } from "./multiBook";

export interface SingleSearchMemory {
  key: string;
  snapshot?: SearchSnapshot;
  filterKey: string;
  cancelled: boolean;
  error: string;
}
export interface BatchSearchMemory {
  key: string;
  batch?: BatchSnapshot;
  checks: BookCheck[];
  stopped: boolean;
  error: string;
}
interface Session {
  single?: SingleSearchMemory;
  batch?: BatchSearchMemory;
  searchUrl?: string;
  multiForm?: {
    books: string[];
    storeIds: string[];
    run?: { id: number; queries: string[]; storeIds: string[] };
  };
}
const SearchSession = createContext<{ current: Session } | null>(null);
export function SearchSessionProvider({ children }: { children: ReactNode }) {
  const session = useRef<Session>({});
  return (
    <SearchSession.Provider value={session}>{children}</SearchSession.Provider>
  );
}
export function useSearchSession() {
  const session = useContext(SearchSession);
  if (!session) throw new Error("Search session provider is missing");
  return session;
}
