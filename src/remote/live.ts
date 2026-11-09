/**
 * The live socket of a client (docs/remote.md RC22 to RC25). The phone (src/remote/runtime.ts) and the layout editor
 * (web/editor/src/session.ts) use it. It opens the socket, pings it, opens it again after a failure with a growing
 * wait, and hands each status from the server to `onStatus`. __tests__/live.test.ts checks it with a fake socket.
 */
import { InvalidMessageError, LIVE_PING, LIVE_PING_MS, LIVE_PONG, LIVE_PONG_WAIT_MS, parseStatus, type Status } from './protocol';

/** The part of the standard `WebSocket` that the client uses. React Native and browsers have it. */
export type SocketLike = {
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  send(message: string): void;
  close(code?: number, reason?: string): void;
};

export type LiveHandlers = {
  /** A status from the server: once after each open, then after each change. */
  onStatus(status: Status): void;
  /** The socket closed or failed. The client opens a new one after `reconnectDelay`. */
  onDown(): void;
  /** The server sent a message that is not a status. This is a server bug: the client closes and opens again. */
  onProblem(message: string): void;
};

export type LiveConnection = {
  /** True from the first status of a socket until the socket closes. */
  readonly connected: () => boolean;
  /** Closes the socket for good. */
  readonly close: () => void;
};

const RETRY_FIRST_MS = 1_000;
const RETRY_MAX_MS = 60_000;

/** The wait before the next open after `failures` failed opens in a row: 1 s, 2 s, 4 s and so on, at most 60 s. */
export function reconnectDelay(failures: number): number {
  return Math.min(RETRY_FIRST_MS * 2 ** Math.max(0, failures - 1), RETRY_MAX_MS);
}

/** Opens the live socket at `address` (`liveAddress` in protocol.ts) and keeps it open until `close`. */
export function connectLive(address: string, handlers: LiveHandlers, openSocket: (address: string) => SocketLike): LiveConnection {
  let socket: SocketLike | null = null;
  let connected = false;
  let stopped = false;
  let failures = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let pongTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimers = () => {
    if (pingTimer !== null) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
    if (pongTimer !== null) {
      clearTimeout(pongTimer);
      pongTimer = null;
    }
  };

  /** Drops the socket. Its late events change nothing, because each handler first checks that it is the current one. */
  const drop = () => {
    clearTimers();
    const old = socket;
    socket = null;
    connected = false;
    if (old !== null) {
      try {
        old.close(1000, 'Closed by the client');
      } catch {
        // A socket that is not open yet or closed already cannot close again: it is gone either way.
      }
    }
  };

  const down = () => {
    drop();
    if (stopped) {
      return;
    }
    failures += 1;
    retryTimer = setTimeout(open, reconnectDelay(failures));
    handlers.onDown();
  };

  function open(): void {
    retryTimer = null;
    const current = openSocket(address);
    socket = current;
    current.onopen = () => {
      if (socket !== current) {
        return;
      }
      pingTimer = setInterval(() => {
        current.send(LIVE_PING);
        if (pongTimer === null) {
          pongTimer = setTimeout(down, LIVE_PONG_WAIT_MS);
        }
      }, LIVE_PING_MS);
    };
    current.onmessage = event => {
      if (socket !== current) {
        return;
      }
      if (event.data === LIVE_PONG) {
        if (pongTimer !== null) {
          clearTimeout(pongTimer);
          pongTimer = null;
        }
        return;
      }
      let status: Status;
      try {
        if (typeof event.data !== 'string') {
          throw new InvalidMessageError('The live message is not text');
        }
        status = parseStatus(JSON.parse(event.data) as unknown);
      } catch (error) {
        handlers.onProblem(`The live message does not read: ${error instanceof Error ? error.message : String(error)}`);
        down();
        return;
      }
      connected = true;
      failures = 0;
      handlers.onStatus(status);
    };
    current.onclose = () => {
      if (socket === current) {
        down();
      }
    };
    current.onerror = current.onclose;
  }

  open();
  return {
    connected: () => connected,
    close: () => {
      stopped = true;
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      drop();
    },
  };
}
