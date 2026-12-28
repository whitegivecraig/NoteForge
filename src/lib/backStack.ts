/**
 * LIFO stack of "back" handlers for the Android hardware / gesture back button.
 *
 * Each overlay (full-screen PDF reader, modal, drawer …) registers itself while
 * it is open; the topmost handler that returns true consumes the back press.
 * Pure module so qa/pure.mjs can test priority, cleanup and error isolation.
 */
export type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

/** Registers a handler on top of the stack and returns an unregister function. */
export function pushBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const index = handlers.lastIndexOf(handler);
    if (index >= 0) handlers.splice(index, 1);
  };
}

/** Runs handlers from newest to oldest; returns true as soon as one handles the press. */
export function runBackHandlers(): boolean {
  for (let i = handlers.length - 1; i >= 0; i -= 1) {
    try {
      if (handlers[i]()) return true;
    } catch {
      // A broken handler must never block the remaining back stack.
    }
  }
  return false;
}

export function backHandlerCount(): number {
  return handlers.length;
}

/** Test helper: clears all registered handlers. */
export function resetBackHandlers(): void {
  handlers.length = 0;
}