import { useEffect, useRef, useState } from "react";
import { apiUrl, ApiError, request } from "./transport";
import type { BookCheck } from "./multiBook";
import { useSearchSession } from "./SearchSession";

export interface BatchSnapshot {
  id: string;
  state: "running" | "completed";
  createdAt: string;
  expiresAt: string;
  books: BookCheck[];
}

export function useBatchSearch(
  queries: string[],
  storeIds: string[],
  generation: number,
) {
  const session = useSearchSession();
  const identity = JSON.stringify([queries, storeIds, generation]);
  const saved =
    session.current.batch?.key === identity ? session.current.batch : undefined;
  const batchRef = useRef(saved?.batch);
  const [checks, setChecks] = useState<BookCheck[]>(
    () =>
      saved?.checks ?? queries.map((query) => ({ query, status: "queued" })),
  );
  const [stopped, setStopped] = useState(saved?.stopped ?? false);
  const [error, setError] = useState(saved?.error ?? "");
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
        remember(
          current.map((check) =>
            ["queued", "running"].includes(check.status)
              ? { ...check, status: "failed", error: message }
              : check,
          ),
          false,
          message,
        ),
      );
      cleanup();
    };
    const accept = (batch: BatchSnapshot) => {
      if (controller.signal.aborted) return;
      batchRef.current = batch;
      remember(batch.books, false, "");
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
    const remembered =
      session.current.batch?.key === identity
        ? session.current.batch
        : undefined;
    if (remembered?.stopped || remembered?.batch?.state === "completed")
      return cleanup;
    timer = setTimeout(() => {
      const pending = remembered?.batch
        ? request<BatchSnapshot>(
            `/api/v1/batches/${encodeURIComponent(remembered.batch.id)}`,
            { signal: controller.signal },
          )
        : request<BatchSnapshot>("/api/v1/batches", {
            method: "POST",
            signal: controller.signal,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              queries: JSON.parse(queryKey),
              ...(storeKey ? { storeIds: storeKey.split(",") } : {}),
            }),
          });
      void pending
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
  }, [queryKey, storeKey, generation]);
  function remember(next: BookCheck[], stopped: boolean, error: string) {
    session.current.batch = {
      key: identity,
      batch: batchRef.current,
      checks: next,
      stopped,
      error,
    };
    return next;
  }
  function cancel() {
    stop.current();
    setStopped(true);
    setError("");
    setChecks((current) =>
      remember(
        current.map((check) =>
          ["queued", "running"].includes(check.status)
            ? { ...check, status: "cancelled" }
            : check,
        ),
        true,
        "",
      ),
    );
  }
  return { checks, stopped, error, cancel };
}
