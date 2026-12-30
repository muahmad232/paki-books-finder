import { useEffect, useRef, useState } from "react";
import { apiUrl, ApiError, request } from "./transport";
import type { BookCheck } from "./multiBook";

export interface BatchSnapshot {
  id: string;
  state: "running" | "completed";
  createdAt: string;
  expiresAt: string;
  books: BookCheck[];
}

export function useBatchSearch(queries: string[], storeIds: string[]) {
  const [checks, setChecks] = useState<BookCheck[]>(() =>
    queries.map((query) => ({ query, status: "queued" })),
  );
  const [stopped, setStopped] = useState(false);
  const [error, setError] = useState("");
  const stop = useRef<() => void>(() => {});
  const queryKey = JSON.stringify(queries),
    storeKey = storeIds.join(",");
  useEffect(() => {
    const controller = new AbortController();
    let stream: EventSource | undefined,
      timer: ReturnType<typeof setTimeout> | undefined;
    let polling = false,
      failures = 0;
    const cleanup = () => {
      controller.abort();
      stream?.close();
      clearTimeout(timer);
    };
    stop.current = cleanup;
    const fail = (message: string) => {
      if (controller.signal.aborted) return;
      setError(message);
      setChecks((current) =>
        current.map((check) =>
          ["queued", "running"].includes(check.status)
            ? { ...check, status: "failed", error: message }
            : check,
        ),
      );
      cleanup();
    };
    const accept = (batch: BatchSnapshot) => {
      if (controller.signal.aborted) return;
      setChecks(batch.books);
      setError("");
      failures = 0;
      if (batch.state === "completed") cleanup();
    };
    async function poll(id: string, expiresAt: string) {
      if (controller.signal.aborted) return;
      if (Date.now() >= Date.parse(expiresAt)) {
        fail("This book-list search expired. Search your list again.");
        return;
      }
      try {
        const next = await request<BatchSnapshot>(
          `/api/v1/batches/${encodeURIComponent(id)}`,
          { signal: controller.signal },
        );
        accept(next);
        if (!controller.signal.aborted)
          timer = setTimeout(() => void poll(id, expiresAt), 5000);
      } catch (e) {
        if (controller.signal.aborted) return;
        if (
          (e instanceof ApiError && [404, 413].includes(e.status)) ||
          ++failures >= 6
        ) {
          fail(
            e instanceof Error
              ? e.message
              : "Couldn’t reconnect. Search your list again.",
          );
          return;
        }
        setError(
          "The service is busy or reconnecting. Your accepted list is still queued; retrying updates…",
        );
        timer = setTimeout(
          () => void poll(id, expiresAt),
          Math.min(30_000, failures * 5000),
        );
      }
    }
    timer = setTimeout(() => {
      void request<BatchSnapshot>("/api/v1/batches", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          queries: JSON.parse(queryKey),
          ...(storeKey ? { storeIds: storeKey.split(",") } : {}),
        }),
      })
        .then((batch) => {
          if (controller.signal.aborted) return;
          accept(batch);
          if (controller.signal.aborted) return;
          const fallback = () => {
            stream?.close();
            if (!polling && !controller.signal.aborted) {
              polling = true;
              timer = setTimeout(
                () => void poll(batch.id, batch.expiresAt),
                5000,
              );
            }
          };
          if (typeof EventSource === "undefined") {
            fallback();
            return;
          }
          stream = new EventSource(
            apiUrl(`/api/v1/batches/${encodeURIComponent(batch.id)}/events`),
          );
          const receive = (event: MessageEvent) => {
            try {
              accept(JSON.parse(event.data) as BatchSnapshot);
            } catch {
              fallback();
            }
          };
          stream.addEventListener("snapshot", receive);
          stream.addEventListener("complete", receive);
          stream.addEventListener("expired", () =>
            fail("This book-list search expired. Search your list again."),
          );
          stream.addEventListener("reconnect", fallback);
          stream.addEventListener("unavailable", fallback);
          stream.onerror = fallback;
        })
        .catch((e) => {
          if (!controller.signal.aborted)
            fail(
              e instanceof Error
                ? e.message
                : "Couldn’t start your book-list search. Please try again.",
            );
        });
    }, 0);
    return cleanup;
  }, [queryKey, storeKey]);
  function cancel() {
    stop.current();
    setStopped(true);
    setError("");
    setChecks((current) =>
      current.map((check) =>
        ["queued", "running"].includes(check.status)
          ? { ...check, status: "cancelled" }
          : check,
      ),
    );
  }
  return { checks, stopped, error, cancel };
}
