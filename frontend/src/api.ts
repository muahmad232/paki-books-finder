import { useEffect, useState } from "react";
import type { Catalog } from "./types";
import { request, ApiError } from "./transport";
export { apiUrl } from "./transport";
export { useBookSearch as useSearch } from "./useBookSearch";

export function useCatalog() {
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    request<Catalog>("/api/v1/stores", { signal: controller.signal })
      .then(setCatalog)
      .catch((e) => {
        if (!controller.signal.aborted)
          setError(
            e instanceof ApiError
              ? e.message
              : "The bookstore list is temporarily unavailable.",
          );
      });
    return () => controller.abort();
  }, [attempt]);
  return { catalog, error, retry: () => setAttempt((v) => v + 1) };
}
