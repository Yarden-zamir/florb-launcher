// A stand-in on Node for the hibernatable WebSockets of the Durable Object (server/live.ts `LiveState`), on the `ws`
// package. scripts/sync-dev-server.mjs and scripts/editor-checks.mjs use it. Like the auto-response, it answers the
// ping without the server code and keeps its time; any other message closes the socket, like `webSocketMessage`.
import { WebSocketServer } from 'ws';

/**
 * `ping` and `pong` are LIVE_PING and LIVE_PONG of src/remote/protocol.ts. `onClose(socket)` is `closeLive` of the
 * server code: it runs when a socket closes, while the socket still has its tags.
 */
export function nodeLive({ ping, pong, onClose }) {
  const sockets = new Map();
  const server = new WebSocketServer({ noServer: true });
  const state = {
    acceptWebSocket(socket, tags) {
      sockets.set(socket, { tags, pingAt: null });
    },
    getWebSockets: () => [...sockets.keys()],
    getTags: socket => sockets.get(socket)?.tags ?? [],
    getWebSocketAutoResponseTimestamp: socket => sockets.get(socket)?.pingAt ?? null,
  };

  /** Finishes an HTTP upgrade. `accept(socket)` must call `acceptLive`. */
  function upgrade(request, netSocket, head, accept) {
    server.handleUpgrade(request, netSocket, head, socket => {
      let attachment = null;
      socket.serializeAttachment = value => {
        attachment = structuredClone(value);
      };
      socket.deserializeAttachment = () => attachment;
      socket.on('message', (data, isBinary) => {
        const entry = sockets.get(socket);
        if (entry !== undefined && !isBinary && data.toString() === ping) {
          entry.pingAt = new Date();
          socket.send(pong);
          return;
        }
        socket.close(1003, `Send only "${ping}"`);
      });
      socket.on('close', () => {
        if (sockets.has(socket)) {
          onClose(socket)
            .catch(problem => console.error(problem))
            .finally(() => sockets.delete(socket));
        }
      });
      Promise.resolve(accept(socket)).catch(problem => {
        console.error(problem);
        socket.close(1011, 'The server could not accept the socket');
      });
    });
  }

  return { state, upgrade };
}
