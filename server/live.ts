/**
 * The live sockets of the sync server (docs/remote.md RC22 to RC25), on the WebSocket Hibernation API of the Durable
 * Object. An open socket that sends nothing costs no duration: the object sleeps, and the auto-response answers each
 * ping without waking it. The object wakes only for an open, a close and a write of the API. Fakes of `LiveState` and
 * `LiveSocket` drive this code in __tests__/server.test.ts; scripts/live-node.mjs is a stand-in on Node.
 */
import { publishStatus, recordSeen, type Live, type Storage } from './api';

/** The part of a hibernatable server WebSocket that this code uses. */
export type LiveSocket = {
  /** 1 while open. A closing socket can stay in `getWebSockets` for a while. */
  readonly readyState: number;
  send(message: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
};

/** The part of the Durable Object state for hibernatable WebSockets. */
export type LiveState<S extends LiveSocket> = {
  acceptWebSocket(socket: S, tags: string[]): void;
  getWebSockets(): S[];
  getTags(socket: S): string[];
  getWebSocketAutoResponseTimestamp(socket: S): Date | null;
};

/** Who opened a socket. The tags hold it: they stay with the socket until it is gone. */
export type LiveOwner = { readonly identity: string; readonly client: string };

const OPEN = 1;
const CLIENT_TAG = 'client:';
const IDENTITY_TAG = 'identity:';
/** The Durable Object refuses a longer tag. */
export const TAG_LIMIT = 256;

function ownerOf<S extends LiveSocket>(state: LiveState<S>, socket: S): LiveOwner {
  const tags = state.getTags(socket);
  const client = tags.find(tag => tag.startsWith(CLIENT_TAG))?.slice(CLIENT_TAG.length);
  const identity = tags.find(tag => tag.startsWith(IDENTITY_TAG))?.slice(IDENTITY_TAG.length);
  if (client === undefined || identity === undefined) {
    throw new Error('A live socket has no client and identity tags: only acceptLive may accept a socket');
  }
  return { identity, client };
}

/** The time of the last ping of a socket, or of its open before the first ping. */
function lastPing<S extends LiveSocket>(state: LiveState<S>, socket: S, now: number): number {
  const attachment: unknown = socket.deserializeAttachment();
  const openedAt = typeof attachment === 'object' && attachment !== null && typeof (attachment as { openedAt?: unknown }).openedAt === 'number' ? (attachment as { openedAt: number }).openedAt : now;
  return Math.max(openedAt, state.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0);
}

/** The open sockets of `state`, as the API sees them. */
export function liveOf<S extends LiveSocket>(state: LiveState<S>, now: number): Live {
  const open = () => state.getWebSockets().filter(socket => socket.readyState === OPEN);
  return {
    seen: () => {
      const seen: Record<string, number> = {};
      for (const socket of open()) {
        const { client } = ownerOf(state, socket);
        seen[client] = Math.max(seen[client] ?? 0, lastPing(state, socket, now));
      }
      return seen;
    },
    send: message => {
      for (const socket of open()) {
        try {
          // Each socket gets the status with its own identity.
          socket.send(message(ownerOf(state, socket).identity));
        } catch {
          // The socket closed after the check. Its close handler sends the next status to the others.
        }
      }
    },
  };
}

/** Accepts a new socket, and sends the status to every open socket, so the new one starts in step (RC22). */
export async function acceptLive<S extends LiveSocket>(state: LiveState<S>, storage: Storage, socket: S, owner: LiveOwner, now: number): Promise<void> {
  const tags = [`${CLIENT_TAG}${owner.client}`, `${IDENTITY_TAG}${owner.identity}`];
  if (tags.some(tag => tag.length > TAG_LIMIT)) {
    throw new Error(`A live socket tag is longer than ${TAG_LIMIT} characters`);
  }
  state.acceptWebSocket(socket, tags);
  socket.serializeAttachment({ openedAt: now });
  await publishStatus(storage, liveOf(state, now));
}

/** A socket closed or failed: keep its last ping as "last seen" (RC25), and tell the others that it left. */
export async function closeLive<S extends LiveSocket>(state: LiveState<S>, storage: Storage, socket: S, now: number): Promise<void> {
  await recordSeen(storage, ownerOf(state, socket).client, lastPing(state, socket, now));
  await publishStatus(storage, liveOf(state, now));
}
