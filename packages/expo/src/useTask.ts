import { useCallback, useRef, useState } from "react";

/** Runs what a button does, one thing at a time, and keeps what went wrong. */
export function useTask(messageOf: (error: unknown) => string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // `busy` would let a second press through before the next render.
  const running = useRef(false);

  const run = useCallback(
    async (task: () => Promise<void>) => {
      if (running.current) return;
      running.current = true;
      setBusy(true);
      setError("");
      try {
        await task();
      } catch (err) {
        setError(messageOf(err));
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [messageOf]
  );
  const clearError = useCallback(() => setError(""), []);
  return { busy, error, run, clearError };
}
