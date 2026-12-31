import { useEffect, useRef, useState } from "react";
import { ApiError, apiUrl, request } from "./transport";
import { requestFilters, viewFilterParams } from "./filters";
import type { SearchFilters, SearchSnapshot } from "./types";
import { useSearchSession } from "./SearchSession";

export function useBookSearch(
  query: string,
  storeIds: string[],
  attempt: number,
  filters: SearchFilters,
) {
  const session = useSearchSession();
  const identity = JSON.stringify([
    query.trim().replace(/\s+/g, " ").toLowerCase(),
    [...storeIds].sort(),
  ]);
  const remembered =
    session.current.single?.key === identity
      ? session.current.single
      : undefined;
  const previousAttempt = useRef(attempt);
  const [snapshot, setSnapshot] = useState<SearchSnapshot | undefined>(
    remembered?.snapshot,
  );
  const [job, setJob] = useState<
    | {
        id: string;
        state: string;
        filterKey: string;
      }
    | undefined
  >(
    remembered?.snapshot
      ? {
          id: remembered.snapshot.id,
          state: remembered.snapshot.state,
          filterKey: remembered.filterKey,
        }
      : undefined,
  );
  const [error, setError] = useState(remembered?.error ?? ""),
    [starting, setStarting] = useState(false),
    [updatingFilters, setUpdatingFilters] = useState(false);
  const [cancelled, setCancelled] = useState(remembered?.cancelled ?? false);
  const cancellation = useRef(remembered?.cancelled ?? false);
  const creating = useRef<AbortController | undefined>(undefined);
  const stopView = useRef<(() => void) | undefined>(undefined);
  const latestFilters = useRef(filters);
  latestFilters.current = filters;
  const lastView = useRef<{ id: string; key: string } | undefined>(
    remembered?.snapshot
      ? { id: remembered.snapshot.id, key: remembered.filterKey }
      : undefined,
  );
  const key = storeIds.join(","),
    filterKey = viewFilterParams(filters);
  function cancel() {
    creating.current?.abort();
    stopView.current?.();
    setCancelled(true);
    setStarting(false);
    setUpdatingFilters(false);
    setError("");
    cancellation.current = true;
    session.current.single = {
      key: identity,
      snapshot,
      filterKey: lastView.current?.key ?? filterKey,
      cancelled: true,
      error: "",
    };
  }
  function remember(next: SearchSnapshot, viewKey: string) {
    session.current.single = {
      key: identity,
      snapshot: next,
      filterKey: viewKey,
      cancelled: cancellation.current,
      error: "",
    };
  }
  useEffect(() => {
    stopView.current?.();
    const controller = new AbortController();
    creating.current = controller;
    const refresh = attempt !== previousAttempt.current;
    previousAttempt.current = attempt;
    const saved = session.current.single;
    if (!refresh && saved?.key === identity) {
      setSnapshot(saved.snapshot);
      setJob(
        saved.snapshot
          ? {
              id: saved.snapshot.id,
              state: saved.snapshot.state,
              filterKey: saved.filterKey,
            }
          : undefined,
      );
      lastView.current = saved.snapshot
        ? { id: saved.snapshot.id, key: saved.filterKey }
        : undefined;
      cancellation.current = saved.cancelled;
      setCancelled(saved.cancelled);
      setStarting(false);
      setUpdatingFilters(false);
      setError(saved.error);
      return () => controller.abort();
    }
    setSnapshot(undefined);
    setJob(undefined);
    setError("");
    setStarting(false);
    setUpdatingFilters(false);
    setCancelled(false);
    cancellation.current = false;
    if (!query) return;
    if (
      query.length < 2 ||
      query.length > 240 ||
      /[\u0000-\u001f\u007f]/.test(query)
    ) {
      setError("Enter a title, author or ISBN between 2 and 240 characters.");
      return;
    }
    setStarting(true);
    const timer = setTimeout(() => {
      if (controller.signal.aborted) return;
      const criteria = latestFilters.current;
      void request<SearchSnapshot>("/api/v1/searches", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          availability: criteria.stock ? "in_stock" : "all",
          filters: requestFilters(criteria),
          ...(key ? { storeIds: key.split(",") } : {}),
        }),
      })
        .then((next) => {
          if (controller.signal.aborted) return;
          lastView.current = { id: next.id, key: viewFilterParams(criteria) };
          remember(next, viewFilterParams(criteria));
          setSnapshot(next);
          setJob({
            id: next.id,
            state: next.state,
            filterKey: viewFilterParams(criteria),
          });
        })
        .catch((e) => {
          if (!controller.signal.aborted)
            setError(
              e instanceof ApiError
                ? e.message
                : "The connection was interrupted. Try your search again.",
            );
        })
        .finally(() => {
          if (!controller.signal.aborted) setStarting(false);
        });
    }, 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, key, attempt]);
  useEffect(() => {
    if (!job) return;
    if (
      (job.state === "completed" || cancelled) &&
      lastView.current?.id === job.id &&
      lastView.current.key === filterKey
    ) {
      setUpdatingFilters(false);
      setError("");
      return;
    }
    const controller = new AbortController();
    let stream: EventSource | undefined,
      timer: ReturnType<typeof setTimeout> | undefined,
      polling = false;
    const started = Date.now(),
      path = `/api/v1/searches/${encodeURIComponent(job.id)}`,
      suffix = `?${filterKey}`;
    const cleanup = () => {
      controller.abort();
      stream?.close();
      clearTimeout(timer);
    };
    stopView.current = cleanup;
    setUpdatingFilters(true);
    setError("");
    const fail = (e: unknown) => {
      if (!controller.signal.aborted) {
        setUpdatingFilters(false);
        setError(
          e instanceof ApiError
            ? e.message
            : "The connection was interrupted. Try your search again.",
        );
      }
    };
    const accept = (next: SearchSnapshot) => {
      if (!controller.signal.aborted) {
        lastView.current = { id: job!.id, key: filterKey };
        remember(next, filterKey);
        setSnapshot(next);
        setUpdatingFilters(false);
        setJob((current) =>
          current?.id === next.id && current.state !== next.state
            ? { ...current, state: next.state }
            : current,
        );
      }
    };
    async function poll() {
      if (controller.signal.aborted) return;
      if (Date.now() - started > 1_200_000) {
        fail(new Error("timeout"));
        return;
      }
      try {
        const next = await request<SearchSnapshot>(path + suffix, {
          signal: controller.signal,
        });
        accept(next);
        if (!cancelled && next.state !== "completed")
          timer = setTimeout(() => void poll(), 5000);
      } catch (e) {
        fail(e);
      }
    }
    const fallback = () => {
      stream?.close();
      if (!polling && !controller.signal.aborted) {
        polling = true;
        timer = setTimeout(() => void poll(), 5000);
      }
    };
    timer = setTimeout(() => {
      if (cancelled || job.state === "completed") {
        void poll();
        return;
      }
      if (typeof EventSource === "undefined") {
        fallback();
        return;
      }
      stream = new EventSource(apiUrl(path + "/events" + suffix));
      const receive = (event: MessageEvent) => {
        try {
          const next = JSON.parse(event.data) as SearchSnapshot;
          accept(next);
          if (next.state === "completed") stream?.close();
        } catch {
          fallback();
        }
      };
      stream.addEventListener("snapshot", receive);
      stream.addEventListener("complete", receive);
      stream.addEventListener("expired", () => {
        stream?.close();
        fail(
          new ApiError("This search has expired. Please search again.", 404),
        );
      });
      stream.addEventListener("unavailable", fallback);
      stream.addEventListener("reconnect", fallback);
      stream.onerror = fallback;
    }, 200);
    return () => {
      cleanup();
      if (stopView.current === cleanup) stopView.current = undefined;
    };
  }, [job, filterKey, cancelled]);
  return { snapshot, error, starting, updatingFilters, cancelled, cancel };
}
