import { connectLive, reconnectDelay, type LiveHandlers, type SocketLike } from '../src/remote/live';
import { InvalidMessageError, LIVE_PING, LIVE_PING_MS, LIVE_PONG, LIVE_PONG_WAIT_MS, liveAddress, parseStatus, type Status } from '../src/remote/protocol';

const status: Status = { identity: 'dev@example.com', revision: 3, savedAt: 10, by: 'editor (dev@example.com)', appsUploadedAt: null, widgetsUploadedAt: 5, lastSeen: { phone: 9 }, live: ['phone'] };

type FakeSocket = SocketLike & { readonly address: string; readonly sent: string[]; closed: boolean };

function setup() {
  const sockets: FakeSocket[] = [];
  const handlers = { onStatus: jest.fn(), onDown: jest.fn(), onProblem: jest.fn() } satisfies LiveHandlers;
  const open = (address: string): SocketLike => {
    const socket: FakeSocket = {
      address,
      sent: [],
      closed: false,
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send(message) {
        this.sent.push(message);
      },
      close() {
        this.closed = true;
      },
    };
    sockets.push(socket);
    return socket;
  };
  const connection = connectLive('wss://florb-sync.example.com/api/live?client=phone', handlers, open);
  const latest = () => {
    const socket = sockets.at(-1);
    if (socket === undefined) {
      throw new Error('No socket');
    }
    return socket;
  };
  return { sockets, handlers, connection, latest };
}

describe('live socket client (docs/remote.md RC22 to RC24)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('hands each status to onStatus and counts as connected from the first one', () => {
    const { handlers, connection, latest } = setup();
    latest().onopen?.();
    expect(connection.connected()).toBe(false);
    latest().onmessage?.({ data: JSON.stringify(status) });
    expect(handlers.onStatus).toHaveBeenCalledWith(status);
    expect(connection.connected()).toBe(true);
  });

  it('pings, and opens a new socket when no pong comes', () => {
    const { sockets, handlers, connection, latest } = setup();
    latest().onopen?.();
    latest().onmessage?.({ data: JSON.stringify(status) });
    jest.advanceTimersByTime(LIVE_PING_MS);
    expect(latest().sent).toEqual([LIVE_PING]);
    latest().onmessage?.({ data: LIVE_PONG });
    jest.advanceTimersByTime(LIVE_PONG_WAIT_MS);
    expect(handlers.onDown).not.toHaveBeenCalled();

    jest.advanceTimersByTime(LIVE_PING_MS);
    expect(handlers.onDown).toHaveBeenCalledTimes(1);
    expect(sockets[0].closed).toBe(true);
    expect(connection.connected()).toBe(false);
    jest.advanceTimersByTime(reconnectDelay(1));
    expect(sockets).toHaveLength(2);
  });

  it('waits longer after each failed open, and starts again from 1 s after a status', () => {
    const { sockets, latest } = setup();
    const waits: number[] = [];
    for (let failure = 1; failure <= 8; failure += 1) {
      latest().onclose?.();
      const before = sockets.length;
      jest.advanceTimersByTime(reconnectDelay(failure) - 1);
      expect(sockets).toHaveLength(before);
      jest.advanceTimersByTime(1);
      expect(sockets).toHaveLength(before + 1);
      waits.push(reconnectDelay(failure));
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]);
    latest().onmessage?.({ data: JSON.stringify(status) });
    latest().onclose?.();
    jest.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(10);
  });

  it('reports a message that is not a status, and opens a new socket', () => {
    const { sockets, handlers, latest } = setup();
    latest().onmessage?.({ data: '{"revision": "three"}' });
    expect(handlers.onProblem).toHaveBeenCalledWith(expect.stringContaining('does not read'));
    expect(handlers.onStatus).not.toHaveBeenCalled();
    jest.advanceTimersByTime(reconnectDelay(1));
    expect(sockets).toHaveLength(2);
  });

  it('ignores the late events of an old socket, and opens nothing after close', () => {
    const { sockets, handlers, connection, latest } = setup();
    const first = latest();
    first.onerror?.();
    first.onclose?.();
    expect(handlers.onDown).toHaveBeenCalledTimes(1);
    first.onmessage?.({ data: JSON.stringify(status) });
    expect(handlers.onStatus).not.toHaveBeenCalled();
    connection.close();
    jest.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
  });
});

describe('live protocol', () => {
  it('makes the socket address of a server origin', () => {
    expect(liveAddress('https://florb-sync.example.com', 'phone')).toBe('wss://florb-sync.example.com/api/live?client=phone');
    expect(liveAddress('http://localhost:8787', 'editor')).toBe('ws://localhost:8787/api/live?client=editor');
    expect(() => liveAddress('ftp://example.com', 'phone')).toThrow();
    expect(() => liveAddress('https://example.com', 'Phone')).toThrow();
  });

  it('reads a status and refuses a wrong shape', () => {
    expect(parseStatus(JSON.parse(JSON.stringify(status)))).toEqual(status);
    expect(() => parseStatus({ ...status, live: undefined })).toThrow(InvalidMessageError);
    expect(() => parseStatus({ ...status, lastSeen: { phone: 'now' } })).toThrow(InvalidMessageError);
  });
});
