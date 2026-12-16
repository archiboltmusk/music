import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export type ConnectAction = 'play' | 'pause' | 'toggle' | 'next' | 'prev' | 'shuffle' | 'repeat';

export interface ConnectServerOptions {
  port?: number;
  host?: string;
  authToken?: string;
  onAction: (action: ConnectAction) => void;
  onSeek?: (positionSec: number) => void;
  getStatus: () => Record<string, unknown>;
}

const ACTION_MAP: Record<string, ConnectAction> = {
  '/play': 'play',
  '/pause': 'pause',
  '/toggle': 'toggle',
  '/next': 'next',
  '/prev': 'prev',
  '/previous': 'prev',
  '/shuffle': 'shuffle',
  '/repeat': 'repeat',
};

function readBody(req: IncomingMessage, maxBytes = 4096): Promise<string> {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseSeekSeconds(rawQuery: URLSearchParams, body: string): number | null {
  const fromQuery = rawQuery.get('positionSec') ?? rawQuery.get('sec');
  if (fromQuery !== null) {
    const n = Number(fromQuery);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  if (!body.trim()) return null;
  try {
    const parsed = JSON.parse(body) as { positionSec?: unknown; sec?: unknown };
    const candidate = parsed.positionSec ?? parsed.sec;
    return typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0 ? candidate : null;
  } catch {
    return null;
  }
}

export function createConnectHandler({
  port = 41932,
  host = '127.0.0.1',
  authToken,
  onAction,
  onSeek,
  getStatus,
}: ConnectServerOptions): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (authToken) {
      const auth = req.headers.authorization ?? '';
      if (auth !== `Bearer ${authToken}`) {
        res.writeHead(401);
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
    }

    const parsedUrl = new URL(req.url ?? '/', `http://${host}:${port}`);
    const pathname = parsedUrl.pathname;

    if (req.method === 'GET' && pathname === '/health') {
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, service: 'music-connect' }));
      return;
    }

    if (req.method === 'GET' && pathname === '/status') {
      res.writeHead(200);
      res.end(JSON.stringify(getStatus()));
      return;
    }

    const action = ACTION_MAP[pathname];
    if (req.method === 'POST' && action) {
      onAction(action);
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, action }));
      return;
    }

    if (req.method === 'POST' && pathname === '/seek') {
      void readBody(req)
        .then((body) => {
          const positionSec = parseSeekSeconds(parsedUrl.searchParams, body);
          if (positionSec === null) {
            res.writeHead(400);
            res.end(JSON.stringify({ error: 'Invalid positionSec' }));
            return;
          }
          onSeek?.(positionSec);
          res.writeHead(200);
          res.end(JSON.stringify({ ok: true, action: 'seek', positionSec }));
        })
        .catch(() => {
          if (!res.headersSent) {
            res.writeHead(413);
            res.end(JSON.stringify({ error: 'Payload too large' }));
          }
        });
      return;
    }

    res.writeHead(404);
    res.end(JSON.stringify({ error: 'Not found' }));
  };
}

/**
 * Lightweight localhost HTTP control server for Siri Shortcuts,
 * Home Assistant, Stream Deck, and Alexa bridges.
 */
export function startConnectServer(options: ConnectServerOptions): Server {
  const { port = 41932, host = '127.0.0.1' } = options;
  const server = createServer(createConnectHandler(options));

  server.on('error', (err) => {
    console.warn(`BitChord Connect server error on ${host}:${port}:`, err.message);
  });

  server.listen(port, host);
  return server;
}
