export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The reason of a caught problem, in words. */
export function messageOf(problem: unknown): string {
  return problem instanceof Error ? problem.message : String(problem);
}

/**
 * The fields of a layout object that this version does not know, for example from a newer Florb. A parser adds them to its
 * result, so a phone never loses them. Sorted, because `sameConfig` (src/remote/protocol.ts) compares JSON text.
 */
export function unknownFields(value: unknown, known: ReadonlyArray<string>): object {
  return isObject(value) ? Object.fromEntries(Object.entries(value).filter(([key]) => !known.includes(key)).sort(([a], [b]) => (a < b ? -1 : 1))) : {};
}
