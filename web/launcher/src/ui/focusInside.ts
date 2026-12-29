import type { RefObject } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

/**
 * The focus goes into a layer that opens, so TalkBack and a keyboard go on there, and back when it closes. A text field
 * gets no focus back: it would open the keyboard.
 */
export function useFocusInside(box: RefObject<HTMLElement | null>, ready = true): void {
  useLayoutEffect(() => {
    const before = document.activeElement;
    if (!ready || box.current === null || box.current.contains(before)) {
      return;
    }
    box.current.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && !(before instanceof HTMLInputElement) && before.isConnected) {
        before.focus({ preventScroll: true });
      }
    };
  }, [ready, box]);
}
