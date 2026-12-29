/**
 * What a parser read from `value`, with the fields that it does not know. A newer Florb or the layout editor may have
 * written those, and the next write of this page must not remove them. A known field that is broken fails before this.
 */
export function keep<T extends object>(value: Readonly<Record<string, unknown>>, known: T): T {
  return { ...value, ...known };
}

/** True for two JSON values with the same content, in any key order. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((entry, index) => sameJson(entry, b[index]));
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  const keysA = Object.keys(a).filter(key => (a as Record<string, unknown>)[key] !== undefined);
  const keysB = Object.keys(b).filter(key => (b as Record<string, unknown>)[key] !== undefined);
  return keysA.length === keysB.length && keysA.every(key => sameJson((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
