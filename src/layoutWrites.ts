/**
 * JavaScript's side of the one owner of the stored layout (README R88, LayoutStore.kt). Every read gives the layout with
 * its generation, and every write names the generation that it started from. The native side refuses a write when
 * another write came between (a page moved a tile, the add sheet added a site), so JavaScript changes the new layout
 * again and neither change is lost. No React Native imports: __tests__/layoutWrites.test.ts checks it.
 */
import { InvalidConfigError, parseConfig, validateConfig, type Config } from './config';

export type ConfigState = (
  | { readonly kind: 'missing' }
  | { readonly kind: 'ready'; readonly config: Config }
  | { readonly kind: 'broken'; readonly message: string }
) & {
  /** The native generation of this layout. A write from it succeeds only while no other write came after it. */
  readonly generation: number;
};

/** Why a write replaces the whole layout, so the native side copies the old one first (README R91). '' for an edit. */
export type Replaces = '' | 'server' | 'conflict' | 'restore';

/** The calls of specs/NativeFlorb.ts that read and write the layout. */
export type NativeLayout = {
  readConfig(): { generation: number; json: string };
  setConfig(json: string, baseGeneration: number, replaces: Replaces): Promise<string>;
};

/** The native side cannot read the new layout or copy the old one, so it stored nothing. */
export class LayoutRefusedError extends Error {}

/** How often a change starts again from a newer layout before it gives up. A page writes at most once per gesture. */
export const WRITE_TRIES = 5;

export function readState(native: NativeLayout): ConfigState {
  const { generation, json } = native.readConfig();
  if (json === '') {
    return { kind: 'missing', generation };
  }
  try {
    return { kind: 'ready', config: parseConfig(json), generation };
  } catch (error) {
    if (error instanceof InvalidConfigError) {
      return { kind: 'broken', message: error.message, generation };
    }
    throw error;
  }
}

export type WriteOutcome =
  | { readonly kind: 'stored'; readonly generation: number; readonly config: Config }
  | { readonly kind: 'changed'; readonly generation: number };

/**
 * Stores `config` when the stored layout is still the generation `base`. Answers `changed` when another write came
 * first (nothing stored). `stored` has the checked layout. Throws `InvalidConfigError` before the call, and `LayoutRefusedError` when the native side
 * cannot read it.
 */
export async function writeIfSame(native: NativeLayout, config: Config, base: number, replaces: Replaces = ''): Promise<WriteOutcome> {
  const checked = validateConfig(config);
  const answer = JSON.parse(await native.setConfig(JSON.stringify(checked), base, replaces)) as { outcome?: unknown; generation?: unknown; message?: unknown };
  if (typeof answer.generation === 'number') {
    if (answer.outcome === 'stored') {
      return { kind: 'stored', generation: answer.generation, config: checked };
    }
    if (answer.outcome === 'changed') {
      return { kind: 'changed', generation: answer.generation };
    }
  }
  if (answer.outcome === 'refused') {
    throw new LayoutRefusedError(typeof answer.message === 'string' ? answer.message : 'The launcher did not take the layout');
  }
  throw new Error('The launcher answered an unknown outcome');
}

export type StoredLayout = { readonly config: Config; readonly generation: number };

/**
 * Reads the layout, changes it and writes it from that generation. When another write came between, it reads the new
 * layout and runs `change` again, at most `WRITE_TRIES` times. `change` answers null for nothing to store. Answers the
 * stored layout, or null.
 */
export async function changeLayout(native: NativeLayout, change: (state: ConfigState) => Config | null, replaces: Replaces = ''): Promise<StoredLayout | null> {
  for (let attempt = 0; attempt < WRITE_TRIES; attempt += 1) {
    const state = readState(native);
    const next = change(state);
    if (next === null) {
      return null;
    }
    const outcome = await writeIfSame(native, next, state.generation, replaces);
    if (outcome.kind === 'stored') {
      return { config: outcome.config, generation: outcome.generation };
    }
  }
  throw new Error('The layout kept changing during the write; try again');
}
