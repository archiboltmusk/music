import { describe, expect, it, vi } from 'vitest';
import { PassThrough } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createConnectHandler, type ConnectAction } from './connectServer';

function invokeHandler(
  handler: (req: IncomingMessage, res: ServerResponse) => void,
  method: string,
  url: string,
  options?: { headers?: Record<string, string>; body?: string },
): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve) => {
    const stream = new PassThrough();
    const req = stream as unknown as IncomingMessage;
    req.method = method;
    req.url = url;
    req.headers = Object.fromEntries(
      Object.entries(options?.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    );

    const headers: Record<string, string> = {};
    let status = 200;
    const chunks: Buffer[] = [];
    const resObj = {
      headersSent: false,
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = value;
      },
      writeHead(code: number) {
        status = code;
        resObj.headersSent = true;
        return resObj;
      },
      end(data?: string | Buffer) {
        if (data) chunks.push(typeof data === 'string' ? Buffer.from(data) : data);
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status, json: text ? JSON.parse(text) : null });
      },
    };
    const res = resObj as unknown as ServerResponse;

    handler(req, res);
    if (options?.body) stream.end(options.body);
    else stream.end();
  });
}

describe('connectServer', () => {
  function setup(overrides?: { authToken?: string }) {
    const actions: ConnectAction[] = [];
    const seeks: number[] = [];
    const handler = createConnectHandler({
      authToken: overrides?.authToken,
      onAction: vi.fn((a: ConnectAction) => actions.push(a)),
      onSeek: vi.fn((s: number) => seeks.push(s)),
      getStatus: () => ({ playing: true, title: 'Senorita', positionSec: 42 }),
    });
    return { handler, actions, seeks };
  }

  it('serves /health and /status', async () => {
    const { handler } = setup();
    const health = await invokeHandler(handler, 'GET', '/health');
    expect(health.status).toBe(200);
    expect(health.json).toEqual({ ok: true, service: 'music-connect' });

    const status = await invokeHandler(handler, 'GET', '/status');
    expect(status.status).toBe(200);
    expect(status.json).toEqual({ playing: true, title: 'Senorita', positionSec: 42 });
  });

  it('dispatches playback actions and seek', async () => {
    const { handler, actions, seeks } = setup();

    for (const [path, expected] of [
      ['/play', 'play'],
      ['/pause', 'pause'],
      ['/toggle', 'toggle'],
      ['/next', 'next'],
      ['/prev', 'prev'],
      ['/shuffle', 'shuffle'],
      ['/repeat', 'repeat'],
    ] as const) {
      const res = await invokeHandler(handler, 'POST', path);
      expect(res.status).toBe(200);
      expect(res.json).toEqual({ ok: true, action: expected });
    }
    expect(actions).toEqual(['play', 'pause', 'toggle', 'next', 'prev', 'shuffle', 'repeat']);

    const seekRes = await invokeHandler(handler, 'POST', '/seek', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ positionSec: 95.5 }),
    });
    expect(seekRes.status).toBe(200);
    expect(seekRes.json).toEqual({ ok: true, action: 'seek', positionSec: 95.5 });
    expect(seeks).toEqual([95.5]);
  });

  it('rejects invalid seek, unauthorized requests, and unknown paths', async () => {
    const { handler } = setup({ authToken: 'secret-token' });

    const unauth = await invokeHandler(handler, 'GET', '/status');
    expect(unauth.status).toBe(401);

    const badSeek = await invokeHandler(handler, 'POST', '/seek', {
      headers: { Authorization: 'Bearer secret-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ positionSec: -5 }),
    });
    expect(badSeek.status).toBe(400);

    const missing = await invokeHandler(handler, 'GET', '/unknown', {
      headers: { Authorization: 'Bearer secret-token' },
    });
    expect(missing.status).toBe(404);
  });
});
