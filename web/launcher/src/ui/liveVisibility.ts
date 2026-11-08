/**
 * Whether live icons tick (README R36): only while the pane is on screen. `store.ts` sets it from the launcher's
 * `visible` events. Pages without a launcher (the desktop editor) never set it, so their live icons always tick.
 */
import { useEffect, useState } from 'preact/hooks';

let visible = true;
const listeners = new Set<() => void>();

export function setLiveIconsVisible(next: boolean): void {
  if (next !== visible) {
    visible = next;
    listeners.forEach(listener => listener());
  }
}

/** True while the pane is on screen. */
export function isPageVisible(): boolean {
  return visible;
}

/** Calls `listener` at each change of `isPageVisible`. */
export function onPageVisible(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLiveIconsVisible(): boolean {
  const [, setVersion] = useState(0);
  useEffect(() => {
    const listener = () => setVersion(version => version + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return visible;
}
