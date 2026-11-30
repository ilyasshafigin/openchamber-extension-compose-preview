import { createServer, type IncomingMessage } from 'node:http';
import { resolveFile, searchFiles } from './files';
import { ApiError, RunManager } from './manager';
import { NativeImageError } from './native-images';

async function body(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16 * 1024) throw new ApiError(413, 'Request too large');
    chunks.push(Buffer.from(chunk));
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApiError(400, 'Invalid JSON'); }
}
export function createApi(manager: RunManager, token: string) {
  if (!token) throw new Error('OPENCHAMBER_SERVICE_TOKEN is missing');
  return createServer(async (request, response) => {
    const send = (status: number, value: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify(value));
    };
    try {
      if (request.headers.authorization !== `Bearer ${token}`) throw new ApiError(401, 'Authorization required');
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.method === 'GET' && url.pathname === '/health') return send(200, { ok: true });
      if (request.method === 'GET' && url.pathname === '/capabilities') return send(200, manager.capabilities());
      if (request.method === 'POST' && url.pathname === '/files/search') return send(200, await searchFiles(await body(request)));
      if (request.method === 'POST' && url.pathname === '/files/resolve') return send(200, await resolveFile(await body(request)));
      if (request.method === 'POST' && url.pathname === '/runs') {
        const input = await body(request);
        return send(202, manager.start(input as Parameters<RunManager['start']>[0]));
      }
      const match = /^\/runs\/([A-Za-z0-9_-]+)(?:\/(cancel|images)(?:\/([A-Za-z0-9_-]+)(?:\/(copy|reveal))?)?)?$/.exec(url.pathname);
      if (!match) throw new ApiError(404, 'Route not found');
      const [, id, action, imageId, imageAction] = match;
      if (request.method === 'GET' && !action) return send(200, manager.get(id));
      if (request.method === 'POST' && action === 'cancel' && !imageId) return send(200, manager.cancel(id));
      if (request.method === 'POST' && action === 'images' && imageId && imageAction) {
        if (imageAction === 'copy') await manager.copyPng(id, imageId);
        else await manager.revealInFinder(id, imageId);
        return send(200, { ok: true });
      }
      if (request.method === 'GET' && action === 'images' && imageId && !imageAction) {
        const offset = url.searchParams.get('offset') ?? '0';
        if (!/^\d+$/.test(offset)) throw new ApiError(400, 'Invalid offset');
        return send(200, manager.image(id, imageId, Number(offset)));
      }
      throw new ApiError(404, 'Route not found');
    } catch (error) { send(error instanceof ApiError || error instanceof NativeImageError ? error.status : 500, { error: error instanceof Error ? error.message : 'Service error' }); }
  });
}
