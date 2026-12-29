/**
 * What a parser read from `value`, with the fields that it does not know. A newer Florb or the layout editor may have
 * written those, and the next write of this page must not remove them. A known field that is broken fails before this.
 */
export function keep<T extends object>(value: Readonly<Record<string, unknown>>, known: T): T {
  return { ...value, ...known };
}
