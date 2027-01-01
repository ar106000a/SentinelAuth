/**
 * EventTarget and CustomEvent, with a small stand-in where they don't exist
 * (neither in React Native before 0.88, no CustomEvent in Node 18).
 */
type Listener = (event: Event) => void;

class SmallEventTarget {
  private listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    const known = this.listeners.get(type) ?? new Set();
    this.listeners.set(type, known.add(listener));
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: Event): boolean {
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) {
      try {
        listener(event);
      } catch (error) {
        // One listener's mistake must not stop the others, or the session.
        console.error(error);
      }
    }
    return true;
  }
}

export const EventTargetBase = (
  typeof EventTarget === "undefined" ? SmallEventTarget : EventTarget
) as typeof EventTarget;

export function createEvent<T>(type: string, detail?: T): CustomEvent<T> {
  if (typeof CustomEvent !== "undefined") {
    return new CustomEvent(type, { detail });
  }
  // Node 18 has an EventTarget, which refuses anything but a real Event.
  return (
    typeof EventTarget === "undefined"
      ? { type, detail }
      : Object.defineProperty(new Event(type), "detail", { value: detail })
  ) as CustomEvent<T>;
}
