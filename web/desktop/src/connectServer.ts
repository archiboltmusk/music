import { createServer, type Server } from 'node:http';

export type ConnectAction = 'play' | 'pause' | 'toggle' | 'next' | 'prev';

export interface ConnectServerOptions {
  port?: number;
  onAction: (action: ConnectAction) => void;
  getStatus: () => Record<string, unknown>;
}

/**
 * Lightweight localhost HTTP control server for Siri Shortcuts,
 * Home Assistant, Stream Deck, and Alexa bridges.
 */
export function startConnectServer({
  port = 41932,
  onAction,
  getStatus,
}: ConnectServerOptions): Server {
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'GET' && url === '/status') {
      res.writeHead(200);
      res.end(JSON.stringify(getStatus()));
      return;
    }

    const actionMap: Record<string, ConnectAction> = {
      '/play': 'play',
      '/pause': 'pause',
      '/toggle': 'toggle',
      '/next': 'next',
      '/prev': 'prev',
    };

    const action = actionMap[url];
    if (req.method === 'POST' && action) {
      onAction(action);
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, action }));
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  server.listen(port, '127.0.0.1');
  return server;
}
