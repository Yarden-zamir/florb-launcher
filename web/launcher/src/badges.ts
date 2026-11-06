/** Notification dots (README R32): what an icon or a folder shows for its apps' notifications. No DOM: tests use it. */
import type { NotificationDots } from './model';
import type { NotificationState } from './protocol';

/** Counts above this show as `99+`. */
const MAX_SHOWN = 99;

/**
 * The badge of a set of apps: null for none, '' for a plain dot, else the count as text. A folder passes all its apps;
 * their counts add up.
 */
export function badgeFor(state: NotificationState, style: NotificationDots, packageNames: ReadonlyArray<string>): string | null {
  if (style === 'off' || !state.access) {
    return null;
  }
  const count = packageNames.reduce((sum, packageName) => sum + (state.counts[packageName] ?? 0), 0);
  if (count === 0) {
    return null;
  }
  if (style === 'dot') {
    return '';
  }
  return count > MAX_SHOWN ? `${MAX_SHOWN}+` : String(count);
}
