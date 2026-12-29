import { constants } from 'node:fs';
import { lstat, mkdtemp, open, realpath, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import {
  GALLERY_COPY_CHUNK_BYTES, GALLERY_COPY_MAX_BYTES, GALLERY_EXPORT_MAX_PIXELS, GALLERY_IMAGE_CHUNK_BYTES, GALLERY_MAX_IMAGE_BYTES,
  GALLERY_MAX_IMAGE_DIMENSION, GALLERY_MAX_IMAGE_PIXELS, GALLERY_MAX_PATH_CHARS,
  type GalleryCopyResult, type GalleryImageChunk, type GallerySaveEvent,
} from '../shared/gallery';
import { ApiError } from './manager';
import { NativeImageError, type NativeImageActions } from './native-images';
import { jpegHeader, webpHeader } from './gallery-headers';

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const PNG_HEADER_BYTES = 33;
const MAX_PNG_CHUNKS = 4096;
const MAX_UPLOADS = 2;
const MAX_RECENT_UPLOADS = 128;
const UPLOAD_TTL_MS = 60_000;
const MAX_BASE64_CHARS = Math.ceil(GALLERY_COPY_CHUNK_BYTES / 3) * 4;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

function validCrc(bytes: Buffer, start: number, end: number) {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]!) & 255]!;
  return ((crc ^ 0xffffffff) >>> 0) === bytes.readUInt32BE(end);
}

function invalidPng(): never { throw new ApiError(400, 'Invalid PNG'); }

function pngHeader(bytes: Buffer, maxPixels = GALLERY_MAX_IMAGE_PIXELS) {
  if (bytes.length < PNG_HEADER_BYTES || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('latin1', 12, 16) !== 'IHDR' ||
      !validCrc(bytes, 12, 29)) invalidPng();
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width > GALLERY_MAX_IMAGE_DIMENSION || height > GALLERY_MAX_IMAGE_DIMENSION ||
      width * height > maxPixels) throw new ApiError(413, 'PNG dimensions exceed the gallery limit');
  const [depth, color, compression, filter, interlace] = bytes.subarray(24, 29);
  const depths = color === 0 ? [1, 2, 4, 8, 16] : color === 3 ? [1, 2, 4, 8] :
    color === 2 || color === 4 || color === 6 ? [8, 16] : [];
  if (!depths.includes(depth!) || compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) invalidPng();
  return { width, height, depth: depth!, color };
}

function validateCompletePng(bytes: Buffer) {
  const { depth, color } = pngHeader(bytes, GALLERY_EXPORT_MAX_PIXELS);
  let palette = false;
  let imageDataBytes = 0;
  let idatEnded = false;
  let sawIdat = false;
  for (let offset = PNG_HEADER_BYTES, count = 1; count < MAX_PNG_CHUNKS && offset + 12 <= bytes.length; count++) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length || !/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type) ||
        !validCrc(bytes, offset + 4, end)) invalidPng();
    if (type === 'IEND') {
      if (length === 0 && imageDataBytes > 0 && end + 4 === bytes.length) return;
      invalidPng();
    }
    if (type === 'IDAT') {
      if (idatEnded || (color === 3 && !palette)) invalidPng();
      imageDataBytes += length;
      sawIdat = true;
    } else {
      if (sawIdat) idatEnded = true;
      if (type === 'PLTE') {
        if (palette || sawIdat || color === 0 || color === 4 || !length || length % 3 !== 0 ||
            length > 768 || (color === 3 && length / 3 > 2 ** depth)) invalidPng();
        palette = true;
      } else if (/^[A-Z]/.test(type)) invalidPng();
    }
    offset = end + 4;
  }
  invalidPng();
}

function safeAbsolutePath(value: string | null): value is string {
  return !!value && value.length <= GALLERY_MAX_PATH_CHARS && isAbsolute(value) &&
    !/[\u0000-\u001f\u007f]/u.test(value) && !value.includes(sep === '/' ? '\\' : '/') &&
    !value.split(sep).some((segment) => segment === '.' || segment === '..');
}

function unavailableImage(): ApiError { return new ApiError(404, 'Gallery image is unavailable'); }

async function readRange(file: FileHandle, size: number, position: number) {
  const bytes = Buffer.allocUnsafe(size);
  for (let at = 0; at < size;) {
    const { bytesRead } = await file.read(bytes, at, size - at, position + at);
    if (!bytesRead) throw unavailableImage();
    at += bytesRead;
  }
  return bytes;
}

type GalleryAction = 'clipboard' | 'save';
const SAVE_UNAVAILABLE = 'Saving PNG is unavailable on this system';

interface Upload {
  id: string;
  action: GalleryAction;
  buffer: Buffer;
  next: number;
  expires: number;
  timer?: ReturnType<typeof setTimeout>;
}

class TemporaryPngCleanupError extends ApiError {
  constructor() { super(500, 'Failed to clean up the temporary gallery PNG'); }
}

async function withTemporaryPng<T>(png: Buffer, use: (path: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
  let directory: string | undefined;
  try {
    signal?.throwIfAborted();
    directory = await mkdtemp(join(tmpdir(), 'compose-preview-gallery-'));
    const file = join(directory, 'gallery.png');
    await writeFile(file, png, { flag: 'wx', mode: 0o600, ...(signal ? { signal } : {}) });
    signal?.throwIfAborted();
    return await use(file);
  } finally {
    if (directory) {
      try { await rm(directory, { recursive: true, force: true }); }
      catch { throw new TemporaryPngCleanupError(); }
    }
  }
}

export class GalleryService {
  private readonly uploads = new Map<string, Upload>();
  private readonly recent = new Map<string, number>();
  private picker?: { controller: AbortController; done: Promise<void> };
  private stopping = false;

  constructor(private readonly native: NativeImageActions, private readonly emitSave?: (event: GallerySaveEvent) => void) {}

  async image(directory: string | null, path: string | null, offsetText: string): Promise<GalleryImageChunk> {
    if (!safeAbsolutePath(directory) || !safeAbsolutePath(path)) throw unavailableImage();
    if (!/^\d{1,8}$/.test(offsetText)) throw new ApiError(400, 'Invalid offset');
    const offset = Number(offsetText);
    const rel = relative(directory, path);
    const extension = /\.(png|jpe?g|webp)$/i.exec(rel)?.[1]?.toLowerCase();
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !extension) {
      throw unavailableImage();
    }
    const parts = rel.split(sep);
    const renders = parts.findIndex((part, i) => part === 'build' &&
      parts[i + 1] === 'compose-previews' && parts[i + 2] === 'renders');
    if (renders < 0 || renders + 3 >= parts.length) throw unavailableImage();

    try {
      // The ready directory can itself have an alias. Below its canonical root,
      // require the exact renderer directory and file, without symlink shortcuts.
      const workspace = await realpath(directory);
      const renderer = join(workspace, ...parts.slice(0, renders + 3));
      const candidate = join(workspace, rel);
      if (await realpath(renderer) !== renderer || await realpath(candidate) !== candidate) throw unavailableImage();
      const before = await lstat(candidate, { bigint: true });
      if (!before.isFile()) throw unavailableImage();
      const file = await open(candidate, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const stat = await file.stat({ bigint: true });
        const current = await lstat(candidate, { bigint: true });
        if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino ||
            current.dev !== stat.dev || current.ino !== stat.ino || !current.isFile() ||
            await realpath(renderer) !== renderer || await realpath(candidate) !== candidate) throw unavailableImage();
        if (stat.size < (extension === 'png' ? PNG_HEADER_BYTES : 1)) throw unavailableImage();
        if (stat.size > GALLERY_MAX_IMAGE_BYTES) throw new ApiError(413, `${extension === 'png' ? 'PNG' : 'Image'} exceeds the gallery size limit`);
        const total = Number(stat.size);
        if (offset >= total) throw new ApiError(400, 'Offset is outside the image');
        const size = Math.min(total - offset, GALLERY_IMAGE_CHUNK_BYTES);
        const { width, height } = extension === 'png' ? pngHeader(await readRange(file, PNG_HEADER_BYTES, 0)) :
          extension === 'webp' ? await webpHeader(file, total) : await jpegHeader(file, total);
        const bytes = await readRange(file, size, offset);
        const after = await file.stat({ bigint: true });
        if (after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.ctimeNs !== stat.ctimeNs) throw unavailableImage();
        return { data: bytes.toString('base64'), offset, next: offset + size < total ? offset + size : null,
          total, mime: extension === 'png' ? 'image/png' : extension === 'webp' ? 'image/webp' : 'image/jpeg', width, height };
      } finally { await file.close(); }
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw unavailableImage();
    }
  }

  requireClipboard(): void {
    this.requireRunning();
    try {
      if (this.native.capabilities().copyPng) return;
    } catch { /* Do not expose native errors or local paths. */ }
    throw new ApiError(501, 'Copying PNG to the clipboard is unavailable on this system');
  }

  requireSave(): void {
    this.requireRunning();
    try {
      if (typeof this.native.savePng === 'function' && this.native.capabilities().savePng) return;
    } catch { /* Do not expose native errors or local paths. */ }
    throw new ApiError(501, SAVE_UNAVAILABLE);
  }

  clipboard(input: unknown): Promise<GalleryCopyResult> { return this.receive(input, 'clipboard'); }
  save(input: unknown): Promise<GalleryCopyResult> { return this.receive(input, 'save'); }

  private requireRunning(): void {
    if (this.stopping) throw new ApiError(503, 'The gallery service is shutting down');
  }

  private async receive(input: unknown, action: GalleryAction): Promise<GalleryCopyResult> {
    if (action === 'save') this.requireSave();
    else this.requireClipboard();
    const invalidChunk = `Invalid gallery ${action} chunk`;
    if (!input || typeof input !== 'object' || !('id' in input) || !('offset' in input) || !('total' in input) ||
        !('data' in input) || typeof input.id !== 'string' || input.id.length !== 36 ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.id) ||
        typeof input.offset !== 'number' || !Number.isSafeInteger(input.offset) || input.offset < 0 ||
        typeof input.total !== 'number' || !Number.isSafeInteger(input.total) || input.total <= 0 ||
        typeof input.data !== 'string' || !input.data || input.data.length > MAX_BASE64_CHARS ||
        input.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input.data)) {
      throw new ApiError(400, invalidChunk);
    }
    const { offset, total, data } = input;
    const id = input.id.toLowerCase();
    if (total > GALLERY_COPY_MAX_BYTES) throw new ApiError(413, `PNG exceeds the ${action} size limit`);
    const size = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
    if (!size || size > GALLERY_COPY_CHUNK_BYTES || offset > total - size) {
      throw new ApiError(400, invalidChunk);
    }
    const now = Date.now();
    for (const [key, until] of this.recent) if (until <= now) this.recent.delete(key);
    for (const [key, pending] of this.uploads) {
      if (pending.timer && pending.expires <= now) this.expire(key, pending);
    }
    if (this.recent.has(id)) throw new ApiError(409, `Gallery ${action} upload has already ended`);
    let upload = this.uploads.get(id);
    if (upload ? upload.action !== action || !upload.timer || upload.buffer.length !== total || upload.next !== offset : offset !== 0) {
      throw new ApiError(409, `Unexpected gallery ${action} chunk`);
    }
    if (!upload && (this.uploads.size >= MAX_UPLOADS || this.recent.size + this.uploads.size >= MAX_RECENT_UPLOADS)) {
      throw new ApiError(429, `Too many gallery ${action} uploads; try again shortly`);
    }

    const decoded = Buffer.from(data, 'base64');
    if (decoded.toString('base64') !== data) throw new ApiError(400, invalidChunk);
    if (!upload) {
      upload = { id: input.id, action, buffer: Buffer.allocUnsafe(total), next: 0, expires: now + UPLOAD_TTL_MS };
      const pending = upload;
      upload.timer = setTimeout(() => this.expire(id, pending), UPLOAD_TTL_MS);
      upload.timer.unref();
      this.uploads.set(id, upload);
    }
    decoded.copy(upload.buffer, offset);
    upload.next += decoded.length;
    if (upload.next < total) return { next: upload.next };

    clearTimeout(upload.timer);
    delete upload.timer;
    if (action === 'save') {
      try {
        if (this.picker) throw new ApiError(409, 'A gallery save dialog is already open');
        validateCompletePng(upload.buffer);
        const controller = new AbortController();
        // Reserve the one picker and install its completion promise before running
        // any asynchronous work. Keep the upload slot until temp cleanup finishes.
        const accepted = upload;
        const done = Promise.resolve().then(() => this.finishSave(id, accepted, controller.signal));
        this.picker = { controller, done };
        return { next: null };
      } catch (error) {
        this.retire(id);
        throw error;
      }
    }
    try {
      validateCompletePng(upload.buffer);
      await this.copy(upload.buffer);
      return { next: null };
    } finally {
      this.retire(id);
    }
  }

  shutdown(): Promise<void> {
    this.stopping = true;
    for (const [id, upload] of this.uploads) if (upload.timer) this.expire(id, upload);
    const active = this.picker;
    active?.controller.abort();
    return active?.done ?? Promise.resolve();
  }

  private retire(id: string) {
    this.uploads.delete(id);
    this.recent.set(id, Date.now() + UPLOAD_TTL_MS);
  }

  private expire(id: string, upload: Upload) {
    if (!upload.timer || this.uploads.get(id) !== upload) return;
    clearTimeout(upload.timer);
    this.retire(id);
  }

  private async finishSave(id: string, upload: Upload, signal: AbortSignal) {
    let result: GallerySaveEvent['result'] = 'failed';
    try {
      await withTemporaryPng(upload.buffer, async (path) => {
        if (!this.native.savePng) throw new ApiError(501, SAVE_UNAVAILABLE);
        const outcome = await this.native.savePng(path, signal);
        if (outcome === 'saved' || outcome === 'cancelled') result = outcome;
      }, signal);
    } catch (error) {
      if (error instanceof TemporaryPngCleanupError) console.warn('Failed to clean up the temporary gallery PNG');
    }
    this.retire(id);
    delete this.picker;
    try { this.emitSave?.({ id: upload.id, result }); }
    catch { /* Upload and picker are already released; there is nothing to retry. */ }
  }

  private async copy(png: Buffer) {
    try {
      await withTemporaryPng(png, (path) => this.native.copyPng(path));
    } catch (error) {
      if (error instanceof TemporaryPngCleanupError) throw error;
      if (error instanceof NativeImageError && error.status === 501) {
        throw new ApiError(501, 'Copying PNG to the clipboard is unavailable on this system');
      }
      throw new ApiError(502, 'Failed to copy gallery PNG to the clipboard');
    }
  }
}
