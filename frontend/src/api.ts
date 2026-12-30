import { useEffect, useState } from "react";
import type { Catalog } from "./types";
import { request } from "./transport";
export { apiUrl } from "./transport";
export { useBookSearch as useSearch } from "./useBookSearch";

export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setLoading(true);
    const timeout = setTimeout(() => {
      controller.abort();
      setError("The bookstore list took too long to load. Please try again.");
      setLoading(false);
    }, 15_000);
    request<Catalog>("/api/v1/stores", { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setCatalog(result);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "We couldn’t load the bookstore list. The search service may be temporarily unavailable.",
          );
      })
      .finally(() => {
        clearTimeout(timeout);
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);
  return { catalog, error, loading, retry: () => setAttempt((v) => v + 1) };
}
