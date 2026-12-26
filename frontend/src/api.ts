import { useEffect, useState } from "react";
import type { Catalog, SearchSnapshot } from "./types";

const base = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
export const apiUrl = (path: string) => `${base}${path}`;
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(apiUrl(path), options);
  if (!response.ok) {
    const message =
      response.status === 429
        ? "A few too many requests. Please wait a minute before trying again."
        : response.status === 404
          ? "This search has expired. Start a fresh search to check the shelves again."
          : response.status === 400
            ? "Please check your search and selected bookstores."
            : "We couldn’t reach the search service. Please try again shortly.";
    throw new ApiError(message, response.status);
  }
  return response.json() as Promise<T>;
}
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

export function useSearch(query: string, storeIds: string[], attempt: number) {
  const [snapshot, setSnapshot] = useState<SearchSnapshot>();
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const key = storeIds.join(",");
  useEffect(() => {
    setSnapshot(undefined);
    setError("");
    setStarting(false);
    if (
      query.length < 2 ||
      query.length > 240 ||
      /[\u0000-\u001f\u007f]/.test(query)
    ) {
      setError("Enter a title, author or ISBN between 2 and 240 characters.");
      return;
    }
    const controller = new AbortController();
    let stream: EventSource | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polling = false;
    const started = Date.now();
    setStarting(true);
    function accept(next: SearchSnapshot) {
      if (!controller.signal.aborted) setSnapshot(next);
    }
    function fail(e: unknown) {
      if (!controller.signal.aborted)
        setError(
          e instanceof ApiError
            ? e.message
            : "The connection was interrupted. Try your search again.",
        );
    }
    async function poll(id: string) {
      if (controller.signal.aborted) return;
      if (Date.now() - started > 1_200_000) {
        fail(new Error("timeout"));
        return;
      }
      try {
        const next = await request<SearchSnapshot>(
          `/api/v1/searches/${encodeURIComponent(id)}`,
          { signal: controller.signal },
        );
        accept(next);
        if (next.state !== "completed")
          timer = setTimeout(() => void poll(id), 5_000);
      } catch (e) {
        fail(e);
      }
    }
    function fallback(id: string) {
      stream?.close();
      if (!polling && !controller.signal.aborted) {
        polling = true;
        timer = setTimeout(() => void poll(id), 5_000);
      }
    }
    // Defer one tick so StrictMode's rehearsal effect cannot submit a duplicate job.
    timer = setTimeout(() => {
      void request<SearchSnapshot>("/api/v1/searches", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          availability: "all",
          ...(key ? { storeIds: key.split(",") } : {}),
        }),
      })
        .then((next) => {
          if (controller.signal.aborted) return;
          setStarting(false);
          accept(next);
          if (next.state === "completed") return;
          if (typeof EventSource === "undefined") {
            fallback(next.id);
            return;
          }
          stream = new EventSource(
            apiUrl(`/api/v1/searches/${encodeURIComponent(next.id)}/events`),
          );
          const receive = (event: MessageEvent) => {
            try {
              const data = JSON.parse(event.data) as SearchSnapshot;
              accept(data);
              if (data.state === "completed") stream?.close();
            } catch {
              fallback(next.id);
            }
          };
          stream.addEventListener("snapshot", receive);
          stream.addEventListener("complete", receive);
          stream.addEventListener("expired", () => {
            stream?.close();
            fail(
              new ApiError(
                "This search has expired. Please search again.",
                404,
              ),
            );
          });
          stream.addEventListener("unavailable", () => fallback(next.id));
          stream.addEventListener("reconnect", () => fallback(next.id));
          stream.onerror = () => fallback(next.id);
        })
        .catch(fail)
        .finally(() => {
          if (!controller.signal.aborted) setStarting(false);
        });
    }, 0);
    return () => {
      controller.abort();
      stream?.close();
      clearTimeout(timer);
    };
  }, [query, key, attempt]);
  return { snapshot, error, starting };
}
