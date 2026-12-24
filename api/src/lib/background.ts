/**
 * Work that goes on after the answer is sent, for when the time an answer
 * takes would give something away (does this address have an account?).
 */
const running = new Set<Promise<void>>();

/** Starts `work` without waiting for it. A failure is only logged. */
export function inBackground(name: string, work: () => Promise<void>): void {
  const task = work()
    .catch((err) => {
      console.error(
        JSON.stringify({
          signal: "background_work_failed",
          name,
          error: err instanceof Error ? err.message : String(err),
        })
      );
    })
    .finally(() => running.delete(task));
  running.add(task);
}

/** Waits for everything started so far, and what that starts in turn. */
export async function backgroundWorkDone(): Promise<void> {
  while (running.size > 0) await Promise.all(running);
}
