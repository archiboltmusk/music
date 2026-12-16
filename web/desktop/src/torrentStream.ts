import http from 'node:http';
import { createRequire } from 'node:module';
import { extname } from 'node:path';

const AUDIO_EXTS = new Set(['.flac', '.mp3', '.m4a', '.aac', '.ogg', '.opus', '.wav', '.alac']);

interface TorrentFileLike {
  name: string;
  length: number;
  createReadStream(opts?: { start?: number; end?: number }): NodeJS.ReadableStream;
}

interface TorrentLike {
  infoHash: string;
  name: string;
  numPeers: number;
  files: TorrentFileLike[];
}

interface WebTorrentClientLike {
  add(magnetUri: string, cb: (torrent: TorrentLike) => void): void;
  get(magnetUri: string): TorrentLike | null | undefined;
}

let clientPromise: Promise<WebTorrentClientLike> | null = null;
let server: http.Server | null = null;
let serverPort = 0;
const activeFiles = new Map<string, TorrentFileLike>();

async function getClient(): Promise<WebTorrentClientLike> {
  if (!clientPromise) {
    clientPromise = Promise.resolve().then(() => {
      const req = createRequire(import.meta.url);
      const mod = req('webtorrent') as { default?: new () => WebTorrentClientLike } | (new () => WebTorrentClientLike);
      const WebTorrent = typeof mod === 'function' ? mod : mod.default!;
      return new WebTorrent();
    });
  }
  return clientPromise;
}

function mimeFor(filename: string): string {
  switch (extname(filename).toLowerCase()) {
    case '.flac': return 'audio/flac';
    case '.mp3': return 'audio/mpeg';
    case '.m4a':
    case '.aac': return 'audio/mp4';
    case '.ogg':
    case '.opus': return 'audio/ogg';
    case '.wav': return 'audio/wav';
    default: return 'application/octet-stream';
  }
}

async function ensureServer(): Promise<number> {
  if (server && serverPort > 0) return serverPort;
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const id = url.pathname.replace(/^\/stream\//, '');
    const file = activeFiles.get(id);
    if (!file) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const total = file.length;
    const range = req.headers.range;
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', mimeFor(file.name));

    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/);
      const start = m ? Number(m[1]) : 0;
      const end = m && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': end - start + 1,
      });
      file.createReadStream({ start, end }).pipe(res);
      return;
    }

    res.writeHead(200, { 'Content-Length': total });
    file.createReadStream().pipe(res);
  });

  await new Promise<void>((resolve) => {
    server!.listen(0, '127.0.0.1', () => {
      const addr = server!.address();
      serverPort = typeof addr === 'object' && addr ? addr.port : 0;
      resolve();
    });
  });
  return serverPort;
}

export async function resolveMagnetStream(magnetUri: string): Promise<{
  streamUrl: string;
  name: string;
  size: number;
  numPeers: number;
}> {
  const port = await ensureServer();
  const client = await getClient();

  const torrent = await new Promise<TorrentLike>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Torrent metadata timeout (15s)')), 15000);
    const existing = client.get(magnetUri);
    if (existing && existing.files.length > 0) {
      clearTimeout(timer);
      resolve(existing);
      return;
    }
    client.add(magnetUri, (t) => {
      clearTimeout(timer);
      resolve(t);
    });
  });

  const audioFiles = torrent.files.filter((f) => AUDIO_EXTS.has(extname(f.name).toLowerCase()));
  const chosen = (audioFiles.length > 0 ? audioFiles : torrent.files).sort((a, b) => b.length - a.length)[0];
  if (!chosen) throw new Error('No playable audio file found in torrent');

  const key = `${torrent.infoHash}-${encodeURIComponent(chosen.name)}`;
  activeFiles.set(key, chosen);

  return {
    streamUrl: `http://127.0.0.1:${port}/stream/${key}`,
    name: chosen.name,
    size: chosen.length,
    numPeers: torrent.numPeers,
  };
}
