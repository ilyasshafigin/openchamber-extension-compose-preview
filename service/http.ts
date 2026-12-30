import { createServer, type IncomingMessage } from 'node:http';
import { GALLERY_CLIPBOARD_PATH, GALLERY_COPY_BODY_BYTES, GALLERY_IMAGE_PATH, GALLERY_SAVE_PATH } from '../shared/gallery';
import { resolveFile, searchFiles } from './files';
import type { GalleryService } from './gallery';
import { ApiError, RunManager } from './manager';
import { NativeImageError } from './native-images';

async function body(request: IncomingMessage, galleryLimit?: number): Promise<unknown> {
  const limit = galleryLimit ?? 16 * 1024;
  if (galleryLimit !== undefined && Number(request.headers['content-length']) > limit) {
    request.resume();
    throw new ApiError(413, 'Request too large');
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of galleryLimit === undefined ? request : request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      if (galleryLimit !== undefined) request.resume();
      throw new ApiError(413, 'Request too large');
    }
    chunks.push(Buffer.from(chunk));
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ApiError(400, 'Invalid JSON'); }
}
export function createApi(manager: RunManager, token: string, gallery?: GalleryService, readSettings?: () => Promise<unknown>) {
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
      if (request.method === 'GET' && url.pathname === '/settings') {
        if (!readSettings) throw new ApiError(503, 'Settings unavailable');
        return send(200, await readSettings());
      }
      if (gallery && request.method === 'GET' && url.pathname === GALLERY_IMAGE_PATH) {
        const query = url.searchParams;
        return send(200, await gallery.image(query.get('directory'), query.get('path'), query.get('offset') ?? '0'));
      }
      if (gallery && request.method === 'POST' && (url.pathname === GALLERY_CLIPBOARD_PATH || url.pathname === GALLERY_SAVE_PATH)) {
        const save = url.pathname === GALLERY_SAVE_PATH;
        if (save) gallery.requireSave();
        else gallery.requireClipboard();
        const input = await body(request, GALLERY_COPY_BODY_BYTES);
        return send(200, await (save ? gallery.save(input) : gallery.clipboard(input)));
      }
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
