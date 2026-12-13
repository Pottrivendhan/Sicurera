import type { Config, Context } from '@netlify/functions';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { Readable } from 'node:stream';
import type { Express } from 'express';
import { createApp } from '../../backend/src/app.js';
import { initDatabase } from './lib/database.js';

let appInstance: Express | null = null;
let initPromise: Promise<Express> | null = null;

async function getInitializedApp(): Promise<Express> {
  if (appInstance) return appInstance;
  if (!initPromise) {
    initPromise = (async () => {
      try {
        await initDatabase();
        appInstance = createApp();
        return appInstance;
      } catch (err) {
        initPromise = null;
        throw err;
      }
    })();
  }
  return initPromise;
}

/**
 * Adapts a Web Fetch Request (Netlify Functions v2) directly into our Express app
 * without duplicating authentication, CSRF, rate-limiting, or storage routes.
 */
export async function dispatchToExpress(
  app: Express,
  request: Request,
  clientIp?: string
): Promise<Response> {
  const url = new URL(request.url);
  const bodyBuffer =
    request.method !== 'GET' && request.method !== 'HEAD'
      ? Buffer.from(await request.arrayBuffer())
      : Buffer.alloc(0);

  return new Promise<Response>((resolve, reject) => {
    const socket = new Socket();
    const remoteIp =
      request.headers.get('x-nf-client-connection-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      clientIp ||
      '127.0.0.1';

    Object.defineProperty(socket, 'remoteAddress', {
      value: remoteIp,
      configurable: true,
    });

    const req = new IncomingMessage(socket);
    req.method = request.method;
    req.url = `${url.pathname}${url.search}`;

    const rawHeaders: Record<string, string> = {};
    request.headers.forEach((value, key) => {
      rawHeaders[key.toLowerCase()] = value;
    });
    if (!rawHeaders.host) {
      rawHeaders.host = url.host;
    }
    if (bodyBuffer.length > 0 && !rawHeaders['content-length']) {
      rawHeaders['content-length'] = String(bodyBuffer.length);
    }
    req.headers = rawHeaders;

    const readable = Readable.from(bodyBuffer.length > 0 ? [bodyBuffer] : []);
    req.push = readable.push.bind(readable);
    req.read = readable.read.bind(readable);
    req.on = readable.on.bind(readable);
    req.once = readable.once.bind(readable);
    req.emit = readable.emit.bind(readable);
    req.pause = readable.pause.bind(readable);
    req.resume = readable.resume.bind(readable);
    req.pipe = readable.pipe.bind(readable);

    const res = new ServerResponse(req);
    const chunks: Buffer[] = [];

    const origWrite = res.write.bind(res);
    res.write = ((
      chunk: unknown,
      encodingOrCb?: BufferEncoding | ((err?: Error | null) => void),
      cb?: (err?: Error | null) => void
    ) => {
      if (chunk) {
        chunks.push(
          Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(
                String(chunk),
                typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8'
              )
        );
      }
      if (typeof encodingOrCb === 'function') {
        encodingOrCb(null);
      } else if (typeof cb === 'function') {
        cb(null);
      }
      return true;
    }) as typeof res.write;

    res.end = ((
      chunk?: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void
    ) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(
          Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(
                String(chunk),
                typeof encodingOrCb === 'string' ? encodingOrCb : 'utf8'
              )
        );
      }

      const headers = new Headers();
      const nodeHeaders = res.getHeaders();
      for (const [key, val] of Object.entries(nodeHeaders)) {
        if (val === undefined) continue;
        if (Array.isArray(val)) {
          for (const item of val) {
            headers.append(key, String(item));
          }
        } else {
          headers.set(key, String(val));
        }
      }

      if (!headers.has('cache-control')) {
        headers.set('cache-control', 'no-store, no-cache, must-revalidate');
      }

      const body = chunks.length > 0 ? Buffer.concat(chunks) : null;
      const status = res.statusCode || 200;

      if (typeof chunk === 'function') chunk();
      else if (typeof encodingOrCb === 'function') encodingOrCb();
      else if (typeof cb === 'function') cb();

      socket.destroy();
      resolve(new Response(body, { status, headers }));
      return res;
    }) as typeof res.end;

    // Unused variable keep-alive check avoided
    void origWrite;

    try {
      app(req, res);
    } catch (err) {
      socket.destroy();
      reject(err);
    }
  });
}

export default async function handler(request: Request, context: Context): Promise<Response> {
  try {
    const app = await getInitializedApp();
    return await dispatchToExpress(app, request, context.ip);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    return new Response(
      JSON.stringify({
        success: false,
        error: message,
      }),
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        },
      }
    );
  }
}

export const config: Config = {
  path: '/api/*',
};
