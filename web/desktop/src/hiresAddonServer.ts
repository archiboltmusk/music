import http from 'node:http';
// @ts-expect-error untyped ESM JS module from upgraded bitchord-hires-addon fork
import { resolveStream, searchAll } from './hiresAddon/router.js';

let server: http.Server | null = null;
let boundPort = 0;

export async function startLocalHiresAddonServer(): Promise<number> {
  if (server && boundPort > 0) return boundPort;

  const sendJson = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(JSON.stringify(body));
  };

  server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/manifest.json') {
        return sendJson(res, 200, {
          id: 'bitchord-hires-local',
          name: 'Hi-Res Lossless (Built-in)',
          version: '2.0.0',
          description: 'Bundled Arcod + PencariMusic + Tidal + Internet Archive FLAC + JioSaavn 320k with 60s circuit-breaker.',
          resources: ['search', 'stream'],
          bitchordAuth: false,
          checkValidLossless: 1,
          allowDownloads: 1,
          settings: [
            {
              key: 'quality',
              type: 'select',
              default: 'lossless',
              options: [
                { label: 'Lossless (FLAC, up to 24/192)', value: 'lossless' },
                { label: 'High (FLAC, up to 24/96)', value: 'high' },
                { label: 'Low (data saver)', value: 'low' },
              ],
            },
          ],
        });
      }

      if (url.pathname === '/health') {
        return sendJson(res, 200, { ok: true, port: boundPort });
      }

      if (url.pathname === '/search') {
        const q = url.searchParams.get('q') ?? '';
        const quality = url.searchParams.get('quality') ?? 'LOSSLESS';
        const result = await searchAll(q, quality);
        return sendJson(res, 200, result);
      }

      if (url.pathname.startsWith('/stream/')) {
        const id = decodeURIComponent(url.pathname.slice('/stream/'.length));
        const quality = url.searchParams.get('quality') ?? 'LOSSLESS';
        const atmos = url.searchParams.get('atmos') ?? 'auto';
        const resolved = await resolveStream(id, quality, atmos);
        if (!resolved) return sendJson(res, 404, { error: 'Not found' });
        return sendJson(res, 200, resolved);
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
    }
  });

  const listenOn = (port: number) =>
    new Promise<number>((resolve, reject) => {
      const onErr = (err: Error) => {
        server?.off('error', onErr);
        reject(err);
      };
      server!.once('error', onErr);
      server!.listen(port, '127.0.0.1', () => {
        server?.off('error', onErr);
        const addr = server!.address();
        resolve(typeof addr === 'object' && addr ? addr.port : port);
      });
    });

  try {
    boundPort = await listenOn(47822);
  } catch {
    boundPort = await listenOn(0);
  }
  return boundPort;
}
