import { useCallback, useEffect, useRef, useState, type DependencyList } from "react";

export type AsyncResourceState<T> =
  | { status: "loading" }
  | { status: "loaded"; data: T }
  | { status: "error"; error: unknown; message: string };

export interface UseAsyncResourceOptions<T> {
  enabled?: boolean;
  formatError: (error: unknown) => string;
  onSuccess?: (data: T) => void;
}

/**
 * Reusable async resource state machine with AbortController cleanup, StrictMode-safe
 * sequence guarding, and explicit retry triggering.
 */
export function useAsyncResource<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  deps: DependencyList,
  options: UseAsyncResourceOptions<T>,
): { state: AsyncResourceState<T>; retry: () => void } {
  const { enabled = true } = options;
  const [state, setState] = useState<AsyncResourceState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const requestIdRef = useRef(0);
  const loaderRef = useRef(loader);
  const formatErrorRef = useRef(options.formatError);
  const onSuccessRef = useRef(options.onSuccess);

  loaderRef.current = loader;
  formatErrorRef.current = options.formatError;
  onSuccessRef.current = options.onSuccess;

  useEffect(() => {
    if (!enabled) {
      setState((prev) => (prev.status === "loading" ? prev : { status: "loading" }));
      return;
    }
    const id = ++requestIdRef.current;
    const controller = new AbortController();
    setState({ status: "loading" });
    void loaderRef.current(controller.signal).then((data) => {
      if (id !== requestIdRef.current || controller.signal.aborted) return;
      onSuccessRef.current?.(data);
      setState({ status: "loaded", data });
    }).catch((error: unknown) => {
      if (id !== requestIdRef.current || controller.signal.aborted) return;
      setState({ status: "error", error, message: formatErrorRef.current(error) });
    });
    return () => {
      requestIdRef.current += 1;
      controller.abort();
    };
    // Callers supply the exact reactive dependency list for loader execution.
  }, [enabled, attempt, ...deps]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  return { state, retry };
}
