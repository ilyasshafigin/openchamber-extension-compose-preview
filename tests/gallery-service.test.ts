import { expect, spyOn, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
  GALLERY_CLIPBOARD_PATH, GALLERY_COPY_BODY_BYTES, GALLERY_COPY_CHUNK_BYTES, GALLERY_COPY_MAX_BYTES,
  GALLERY_IMAGE_CHUNK_BYTES, GALLERY_IMAGE_PATH, GALLERY_MAX_IMAGE_BYTES, GALLERY_MAX_IMAGE_DIMENSION,
  GALLERY_SAVE_PATH, type GalleryImageChunk, type GallerySaveEvent,
} from '../shared/gallery';
import { GalleryService } from '../service/gallery';
import { createApi } from '../service/http';
import { RunManager } from '../service/manager';
import type { NativeImageActions } from '../service/native-images';

function chunk(type: string, contents: Buffer) {
  const bytes = Buffer.alloc(contents.length + 12);
  bytes.writeUInt32BE(contents.length);
  bytes.write(type, 4, 'ascii');
  contents.copy(bytes, 8);
  bytes.writeUInt32BE(Bun.hash.crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function png({ width = 1, height = 1, padding = 0 }: { width?: number; height?: number; padding?: number } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const parts = [Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header)];
  if (padding) parts.push(chunk('tEXt', Buffer.alloc(padding)));
  return Buffer.concat([...parts, chunk('IDAT', deflateSync(Buffer.from([0, 255, 0, 0, 255]))), chunk('IEND', Buffer.alloc(0))]);
}

const noNative: NativeImageActions = {
  capabilities: () => ({ copyPng: false, revealInFinder: false }),
  copyPng: async () => { throw new Error('Unexpected clipboard access'); },
  revealInFinder: async () => { throw new Error('Unexpected Finder access'); },
};
const nativeCopy = (copyPng: NativeImageActions['copyPng']): NativeImageActions => ({
  ...noNative, capabilities: () => ({ copyPng: true, revealInFinder: false }), copyPng,
});
const nativeSave = (savePng: NonNullable<NativeImageActions['savePng']>, copyPng = noNative.copyPng): NativeImageActions => ({
  ...noNative, capabilities: () => ({ copyPng: true, revealInFinder: false, savePng: true }), savePng, copyPng,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const render = (dir: string, ...parts: string[]) => join(dir, 'build', 'compose-previews', 'renders', ...parts);
const imageUrl = (directory: string, path: string, offset?: number) =>
  `${GALLERY_IMAGE_PATH}?${new URLSearchParams({ directory, path, ...(offset !== undefined ? { offset: String(offset) } : {}) })}`;

async function put(path: string, bytes: Buffer = png()) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
}

async function fixture(run: (f: {
  workspace: string;
  root: string;
  url: string;
  gallery: GalleryService;
  get: (path: string, offset?: number, directory?: string) => Promise<Response>;
  post: (data: unknown) => Promise<Response>;
  save: (data: unknown) => Promise<Response>;
}) => Promise<void>, native = noNative, emitSave?: (event: GallerySaveEvent) => void) {
  const root = await mkdtemp(join(tmpdir(), 'gallery-service-test-'));
  const workspace = join(root, 'sample');
  await mkdir(workspace);
  const manager = new RunManager({ dataDir: join(root, 'state'), nativeImageActions: native });
  const gallery = new GalleryService(native, emitSave);
  const server = createApi(manager, 'test-token', gallery);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No test server address');
  const url = `http://127.0.0.1:${address.port}`;
  const headers = { authorization: 'Bearer test-token', 'content-type': 'application/json' };
  try {
    await run({ root, workspace, url, gallery,
      get: (path, offset, directory = workspace) => fetch(url + imageUrl(directory, path, offset), { headers }),
      post: (data) => fetch(url + GALLERY_CLIPBOARD_PATH, { method: 'POST', headers, body: JSON.stringify(data) }),
      save: (data) => fetch(url + GALLERY_SAVE_PATH, { method: 'POST', headers, body: JSON.stringify(data) }),
    });
  } finally {
    await gallery.shutdown();
    manager.shutdown();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
}

function upload(input: Buffer, id = randomUUID(), split = input.length) {
  const part = (offset: number, end: number) => ({
    id, offset, total: input.length, data: input.subarray(offset, end).toString('base64'),
  });
  return [part(0, split), part(split, input.length)] as const;
}

test('gallery authorization runs before either gallery handler or capability check', async () => {
  await fixture(async ({ workspace, url, gallery }) => {
    const path = render(workspace, 'preview.png');
    await put(path);
    const image = spyOn(gallery, 'image');
    const capability = spyOn(gallery, 'requireClipboard');
    try {
      expect((await fetch(url + imageUrl(workspace, path))).status).toBe(401);
      expect((await fetch(url + GALLERY_CLIPBOARD_PATH, { method: 'POST', body: '{}' })).status).toBe(401);
      expect(image).not.toHaveBeenCalled();
      expect(capability).not.toHaveBeenCalled();
    } finally { image.mockRestore(); capability.mockRestore(); }
  });
});

test('root and module renderer PNGs return bounded chunks and dimensions on every response', async () => {
  await fixture(async ({ workspace, get }) => {
    const root = render(workspace, 'root.png');
    const module = render(join(workspace, 'app'), 'nested', 'screen.png');
    const bytes = png({ padding: GALLERY_IMAGE_CHUNK_BYTES });
    await put(root);
    await put(module, bytes);
    expect((await get(root)).status).toBe(200);
    const first = await get(module);
    expect(first.status).toBe(200);
    const a = await first.json() as GalleryImageChunk;
    expect(a).toMatchObject({ width: 1, height: 1, mime: 'image/png', offset: 0,
      total: bytes.length, next: GALLERY_IMAGE_CHUNK_BYTES });
    const second = await get(module, a.next!);
    expect(second.status).toBe(200);
    const b = await second.json() as GalleryImageChunk;
    expect(b).toMatchObject({ width: 1, height: 1, mime: 'image/png', offset: a.next, total: bytes.length, next: null });
    expect(Buffer.concat([Buffer.from(a.data, 'base64'), Buffer.from(b.data, 'base64')]).equals(bytes)).toBe(true);
    expect((await get(module, bytes.length)).status).toBe(400);
  });
});

// Minimal metadata fixtures: the service validates headers, not compressed pixels.
function jpeg(width = 7, height = 5, marker = 0xc0) {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 4, 1, 2, 0xff, marker, 0, 11, 8,
    height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]);
}
function webpChunk(type: string, data: Buffer) {
  const header = Buffer.alloc(8);
  header.write(type, 0, 'ascii'); header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data, ...(data.length & 1 ? [Buffer.alloc(1)] : [])]);
}
function webp(...chunks: Buffer[]) {
  const header = Buffer.alloc(12);
  header.write('RIFF'); header.writeUInt32LE(4 + chunks.reduce((sum, value) => sum + value.length, 0), 4);
  header.write('WEBP', 8);
  return Buffer.concat([header, ...chunks]);
}
const vp8 = () => webpChunk('VP8 ', Buffer.from([0, 0, 0, 0x9d, 1, 0x2a, 7, 0, 5, 0]));
const vp8l = () => webpChunk('VP8L', Buffer.from([0x2f, 6, 0, 1, 0]));
const vp8x = (flags = 0, width = 7, height = 5) => {
  const data = Buffer.alloc(10); data[0] = flags;
  data.writeUIntLE(width - 1, 4, 3); data.writeUIntLE(height - 1, 7, 3);
  return webpChunk('VP8X', data);
};

test('gallery accepts real baseline JPEG and static WebP encoder output', async () => {
  // Generated from a 2x1 red/green PPM with sips and cwebp, respectively.
  const jpegBytes = Buffer.from('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAqADAAQAAAABAAAAAQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAQACAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A7PwZ/wAifoX/AF4Wv/opa6Wua8Gf8ifoX/Xha/8Aopa6Wv4DPqD/2Q==', 'base64');
  const webpBytes = Buffer.from('UklGRjoAAABXRUJQVlA4IC4AAACwAQCdASoCAAEAAgA0JaACdAEO/gLsAM4+b/zhItX/zYH/t5/4I96RV6u8gAAA', 'base64');
  await fixture(async ({ workspace, get }) => {
    for (const [name, data, mime] of [['real.jpg', jpegBytes, 'image/jpeg'], ['real.webp', webpBytes, 'image/webp']] as const) {
      const path = render(workspace, name); await put(path, data);
      const response = await get(path);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ mime, width: 2, height: 1, data: data.toString('base64') });
    }
  });
});

test('gallery rejects high-bit WebP identifiers and excessive JPEG marker fill', async () => {
  await fixture(async ({ workspace, get }) => {
    for (const index of [0, 8, 12]) {
      const data = webp(vp8()); data[index] = data[index]! | 0x80;
      const path = render(workspace, `corrupt-${index}.webp`); await put(path, data);
      expect((await get(path)).status).toBe(400);
    }
    const path = render(workspace, 'fill.jpg');
    await put(path, Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(3, 0xff), jpeg().subarray(3)]));
    expect((await get(path)).status).toBe(200);
    await put(path, Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(4097, 0xff), jpeg().subarray(3)]));
    expect((await get(path)).status).toBe(400);
  });
});

test('JPEG and static WebP metadata and chunk transport match their suffixes', async () => {
  await fixture(async ({ workspace, get }) => {
    const fixtures = [
      ['baseline.JPG', jpeg(), 'image/jpeg'], ['progressive.jpeg', jpeg(7, 5, 0xc2), 'image/jpeg'],
      ['lossy.webp', webp(vp8()), 'image/webp'], ['lossless.WEBP', webp(vp8l()), 'image/webp'],
      ['extended.webp', webp(vp8x(), vp8()), 'image/webp'],
    ] as const;
    for (const [name, data, mime] of fixtures) {
      const path = render(workspace, name); await put(path, data);
      const first = await get(path);
      expect(first.status).toBe(200);
      expect(await first.json()).toMatchObject({ mime, width: 7, height: 5, total: data.length, offset: 0 });
      const later = await get(path, 3);
      expect(await later.json()).toMatchObject({ mime, width: 7, height: 5, offset: 3, data: data.subarray(3).toString('base64') });
    }
    const data = Buffer.concat([jpeg(), Buffer.alloc(GALLERY_IMAGE_CHUNK_BYTES)]);
    const path = render(workspace, 'chunked.jpg'); await put(path, data);
    const first = await (await get(path)).json() as GalleryImageChunk;
    const second = await (await get(path, first.next!)).json() as GalleryImageChunk;
    expect(first.next).toBe(GALLERY_IMAGE_CHUNK_BYTES);
    expect(Buffer.concat([Buffer.from(first.data, 'base64'), Buffer.from(second.data, 'base64')])).toEqual(data);
  });
});

test('JPEG and WebP reject mismatches, malformed metadata, animation and excessive dimensions', async () => {
  await fixture(async ({ workspace, get }) => {
    const cases: Array<[string, Buffer, number]> = [
      ['wrong.jpg', png(), 400], ['wrong.webp', jpeg(), 400], ['wrong.png', webp(vp8x(), vp8()), 400],
      ['bad.jpg', jpeg().subarray(0, 14), 400], ['large.jpeg', jpeg(8193), 413],
      ['bad.webp', webp(vp8()).subarray(0, 20), 400], ['animated.webp', webp(vp8x(2), vp8()), 400],
      ['animchunk.webp', webp(vp8x(), webpChunk('ANIM', Buffer.alloc(6)), vp8()), 400],
      ['canvas.webp', webp(vp8x(0, 8), vp8()), 400],
      ['large.webp', webp(vp8x(0, 8193, 5), vp8()), 413],
      ['unsupported.gif', png(), 404],
    ];
    for (const [name, data, status] of cases) {
      const path = render(workspace, name); await put(path, data);
      expect((await get(path)).status).toBe(status);
    }
    const oversized = render(workspace, 'large.jpg'); await put(oversized, jpeg());
    await truncate(oversized, GALLERY_MAX_IMAGE_BYTES + 1);
    expect((await get(oversized)).status).toBe(413);
  });
});

test('gallery rejects traversal, neighboring workspaces, wrong renderer locations and symlinks', async () => {
  await fixture(async ({ root, workspace, get }) => {
    const neighbor = render(join(root, 'sample-other'), 'neighbor.png');
    const local = render(workspace, 'local.png');
    const outsideRenders = join(workspace, 'build', 'compose-previews', 'elsewhere.png');
    await put(neighbor);
    await put(local);
    await put(outsideRenders);
    await symlink(neighbor, render(workspace, 'linked.png'));
    await symlink(outsideRenders, render(workspace, 'internal-link.png'));
    const module = join(workspace, 'module-link');
    await symlink(join(root, 'sample-other'), module);
    const linkedRenders = render(join(workspace, 'second'));
    await mkdir(dirname(linkedRenders), { recursive: true });
    await symlink(dirname(neighbor), linkedRenders);
    for (const candidate of [neighbor, outsideRenders, render(workspace, 'linked.png'),
      render(workspace, 'internal-link.png'), render(module, 'neighbor.png'), join(linkedRenders, 'neighbor.png'),
      `${dirname(local)}/../renders/local.png`, 'build/compose-previews/renders/local.png']) {
      const response = await get(candidate);
      expect(response.status).toBe(404);
      expect(await response.text()).not.toContain(root);
    }
    const workspaceAlias = join(root, 'ready-workspace-alias');
    await symlink(workspace, workspaceAlias);
    expect((await get(render(workspaceAlias, 'local.png'), 0, workspaceAlias)).status).toBe(200);
  });
});

test.skipIf(process.platform === 'win32')('gallery rejects a FIFO without waiting for a writer', async () => {
  await fixture(async ({ workspace, get }) => {
    const path = render(workspace, 'fifo.png');
    await mkdir(dirname(path), { recursive: true });
    execFileSync('mkfifo', [path]);
    expect((await get(path)).status).toBe(404);
  });
});

test('gallery rejects non-regular, malformed, oversized and over-dimensioned images', async () => {
  await fixture(async ({ workspace, get }) => {
    const directory = render(workspace, 'folder.png');
    await mkdir(directory, { recursive: true });
    expect((await get(directory)).status).toBe(404);
    const broken = render(workspace, 'broken.png');
    const malformed = png();
    malformed[29] = malformed[29]! ^ 1;
    await put(broken, malformed);
    expect((await get(broken)).status).toBe(400);
    const oversized = render(workspace, 'oversized.png');
    await put(oversized);
    await truncate(oversized, GALLERY_MAX_IMAGE_BYTES + 1);
    expect((await get(oversized)).status).toBe(413);
    for (const [width, height] of [[GALLERY_MAX_IMAGE_DIMENSION + 1, 1], [8192, 8192]] as const) {
      const large = render(workspace, 'large.png');
      await put(large, png({ width, height }));
      expect((await get(large)).status).toBe(413);
    }
  });
});

test('composite uploads allow a larger PNG area than source images, but enforce the export limit', async () => {
  const composite = png({ width: 3312, height: 6938 });
  const tooLarge = png({ width: 8192, height: 4097 });
  const seen = deferred<GallerySaveEvent>();
  let copies = 0, saves = 0;
  await fixture(async ({ workspace, get, post, save }) => {
    const path = render(workspace, 'large-source.png');
    await put(path, composite);
    expect((await get(path)).status).toBe(413);
    expect((await post(upload(composite)[0])).status).toBe(200);
    expect((await save(upload(composite)[0])).status).toBe(200);
    expect((await seen.promise).result).toBe('saved');
    expect((await post(upload(tooLarge)[0])).status).toBe(413);
    expect((await save(upload(tooLarge)[0])).status).toBe(413);
    expect(copies).toBe(1);
    expect(saves).toBe(1);
  }, nativeSave(async () => { saves++; return 'saved'; }, async () => { copies++; }), seen.resolve);
});

test('clipboard capability precedes body handling and gallery request bodies have a byte cap', async () => {
  const large = 'ü'.repeat(GALLERY_COPY_BODY_BYTES / 2);
  await fixture(async ({ post }) => {
    expect((await post(large)).status).toBe(501);
  });
  await fixture(async ({ post, url }) => {
    expect((await post(large)).status).toBe(413);
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(url + GALLERY_CLIPBOARD_PATH, {
        method: 'POST', headers: { authorization: 'Bearer test-token', 'transfer-encoding': 'chunked' },
      }, (response) => { response.resume(); resolve(response.statusCode); });
      req.on('error', reject);
      req.write('x'.repeat(GALLERY_COPY_BODY_BYTES));
      req.end('x');
    });
    expect(status).toBe(413);
  }, nativeCopy(noNative.copyPng));
});

test('clipboard enforces chunk sequencing, immutable totals, and canonical bounded base64; copies once at finish', async () => {
  let calls = 0;
  let copiedPath = '';
  const bytes = png({ padding: GALLERY_COPY_CHUNK_BYTES });
  await fixture(async ({ post }) => {
    const [first, final] = upload(bytes, randomUUID(), GALLERY_COPY_CHUNK_BYTES);
    expect((await post(final)).status).toBe(409);
    expect((await post({ ...first, total: GALLERY_COPY_MAX_BYTES + 1 })).status).toBe(413);
    for (const data of ['YQ=!', 'YR==', 'YQ=\n', '', Buffer.alloc(GALLERY_COPY_CHUNK_BYTES + 1).toString('base64')]) {
      expect((await post({ ...first, total: GALLERY_COPY_MAX_BYTES, data })).status).toBe(400);
    }
    const started = await post(first);
    expect(started.status).toBe(200);
    expect(await started.json()).toEqual({ next: GALLERY_COPY_CHUNK_BYTES });
    expect((await post(first)).status).toBe(409);
    expect((await post({ ...final, total: final.total + 1 })).status).toBe(409);
    expect(calls).toBe(0);
    const completed = await post(final);
    expect(completed.status).toBe(200);
    expect(await completed.json()).toEqual({ next: null });
    expect((await post(final)).status).toBe(409);
    expect(calls).toBe(1);
    expect(await stat(dirname(copiedPath)).catch(() => null)).toBeNull();
  }, nativeCopy(async (path) => {
    calls++;
    copiedPath = path;
    expect((await readFile(path)).equals(bytes)).toBe(true);
    if (process.platform !== 'win32') {
      expect((await stat(dirname(path))).mode & 0o777).toBe(0o700);
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    }
  }));
});

test('clipboard keeps finalizing uploads in the cap and rejects concurrent and later single-chunk replays', async () => {
  let calls = 0;
  let entered!: () => void;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { entered = resolve; });
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const bytes = png();
  await fixture(async ({ post }) => {
    const [single] = upload(bytes);
    const [partial, final] = upload(bytes, randomUUID(), 16);
    const [other] = upload(bytes);
    const firstCopy = post(single);
    try {
      await ready;
      expect((await post(single)).status).toBe(409);
      expect((await post(partial)).status).toBe(200);
      expect((await post(other)).status).toBe(429);
      expect(calls).toBe(1);
    } finally { release(); }
    expect((await firstCopy).status).toBe(200);
    expect((await post(single)).status).toBe(409);
    expect((await post(final)).status).toBe(200);
    expect(calls).toBe(2);
  }, nativeCopy(async () => { calls++; entered(); await hold; }));
});

test('expired partial clipboard uploads release their slot and cannot be immediately restarted', async () => {
  const bytes = png();
  let time = Date.now();
  const clock = spyOn(Date, 'now').mockImplementation(() => time);
  try {
    await fixture(async ({ post }) => {
      const [first, final] = upload(bytes, randomUUID(), 16);
      const [second] = upload(bytes, randomUUID(), 16);
      const [third] = upload(bytes, randomUUID(), 16);
      expect((await post(first)).status).toBe(200);
      expect((await post(second)).status).toBe(200);
      expect((await post(third)).status).toBe(429);
      time += 60_001;
      expect((await post(final)).status).toBe(409);
      expect((await post(first)).status).toBe(409);
      expect((await post(third)).status).toBe(200);
    }, nativeCopy(noNative.copyPng));
  } finally { clock.mockRestore(); }
});

test('clipboard rejects incomplete or inconsistent PNGs before native copy and cleans up on native failure', async () => {
  let calls = 0;
  let copiedPath = '';
  const bytes = png();
  const corrupt = Buffer.from(bytes);
  corrupt[corrupt.length - 1] = corrupt[corrupt.length - 1]! ^ 1;
  await fixture(async ({ post }) => {
    for (const malformed of [bytes.subarray(0, -12), corrupt, Buffer.concat([bytes, Buffer.from([0])]),
      Buffer.concat([bytes.subarray(0, 33), bytes.subarray(-12)]),
      png({ width: GALLERY_MAX_IMAGE_DIMENSION + 1 })]) {
      expect([400, 413]).toContain((await post(upload(malformed)[0])).status);
    }
    expect(calls).toBe(0);
    const [single] = upload(bytes);
    const failed = await post(single);
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error: 'Failed to copy gallery PNG to the clipboard' });
    expect(calls).toBe(1);
    expect(await stat(dirname(copiedPath)).catch(() => null)).toBeNull();
    expect((await post(single)).status).toBe(409);
    expect(calls).toBe(1);
  }, nativeCopy(async (path) => {
    calls++;
    copiedPath = path;
    throw new Error(`Failed to copy ${path}`);
  }));
});

test('save checks authorization and capability before parsing its bounded request body', async () => {
  const tooLarge = 'ü'.repeat(GALLERY_COPY_BODY_BYTES / 2);
  await fixture(async ({ url, gallery, save }) => {
    const capability = spyOn(gallery, 'requireSave');
    try {
      expect((await fetch(url + GALLERY_SAVE_PATH, { method: 'POST', body: '{}' })).status).toBe(401);
      expect(capability).not.toHaveBeenCalled();
      expect((await save(tooLarge)).status).toBe(501);
    } finally { capability.mockRestore(); }
  });
  await fixture(async ({ save, url }) => {
    const caps = await fetch(url + '/capabilities', { headers: { authorization: 'Bearer test-token' } });
    expect(await caps.json()).toEqual({ copyPng: true, revealInFinder: false, savePng: true });
    expect((await save(tooLarge)).status).toBe(413);
  }, nativeSave(async () => { throw new Error('Must not start a picker'); }));
});

test('save and clipboard share slots without allowing mixed, reordered, invalid or replayed chunks', async () => {
  const seen = deferred<GallerySaveEvent>();
  let pickers = 0;
  let copies = 0;
  await fixture(async ({ save, post }) => {
    const bytes = png();
    const [first, final] = upload(bytes, randomUUID(), 16);
    const [clip, clipFinal] = upload(bytes, randomUUID(), 16);
    const [third] = upload(bytes);
    expect((await save(final)).status).toBe(409);
    expect((await save(upload(bytes.subarray(0, -12))[0])).status).toBe(400);
    expect(pickers).toBe(0);
    expect(await (await save(first)).json()).toEqual({ next: 16 });
    expect((await save(first)).status).toBe(409);
    expect((await post(final)).status).toBe(409);
    expect((await save({ ...final, total: final.total + 1 })).status).toBe(409);
    expect(await (await post(clip)).json()).toEqual({ next: 16 });
    expect((await save(clipFinal)).status).toBe(409);
    expect((await save(third)).status).toBe(429);
    expect(pickers).toBe(0);
    expect(copies).toBe(0);
    expect(await (await save(final)).json()).toEqual({ next: null });
    expect(await seen.promise).toEqual({ id: first.id, result: 'saved' });
    expect((await save(final)).status).toBe(409);
    expect((await post(final)).status).toBe(409);
    expect(await (await post(clipFinal)).json()).toEqual({ next: null });
    expect(pickers).toBe(1);
    expect(copies).toBe(1);
  }, nativeSave(async () => { pickers++; return 'saved'; }, async () => { copies++; }), seen.resolve);
});

test('save acknowledges before picker completion, only one picker opens, and emits after cleanup', async () => {
  const started = deferred<string>();
  const release = deferred<void>();
  const seen = deferred<GallerySaveEvent>();
  let pickers = 0;
  const bytes = png();
  await fixture(async ({ save }) => {
    const [one] = upload(bytes);
    const [other] = upload(bytes);
    try {
      const response = await save(one);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ next: null });
      const path = await started.promise;
      expect((await readFile(path)).equals(bytes)).toBe(true);
      if (process.platform !== 'win32') {
        expect((await stat(dirname(path))).mode & 0o777).toBe(0o700);
        expect((await stat(path)).mode & 0o777).toBe(0o600);
      }
      expect((await save(one)).status).toBe(409);
      expect((await save(other)).status).toBe(409);
      expect(pickers).toBe(1);
      release.resolve();
      expect(await seen.promise).toEqual({ id: one.id, result: 'saved' });
      expect(await stat(dirname(path)).catch(() => null)).toBeNull();
      expect((await save(one)).status).toBe(409);
    } finally { release.resolve(); }
  }, nativeSave(async (path) => { pickers++; started.resolve(path); await release.promise; return 'saved'; }), seen.resolve);
});

test.each(['cancelled', 'failed'] as const)('save emits a path-free %s result and removes the temporary input', async (result) => {
  let path = '';
  const seen = deferred<GallerySaveEvent>();
  await fixture(async ({ save }) => {
    const [one] = upload(png());
    expect(await (await save(one)).json()).toEqual({ next: null });
    expect(await seen.promise).toEqual({ id: one.id, result });
    expect(path).not.toBe('');
    expect(await stat(dirname(path)).catch(() => null)).toBeNull();
    expect((await save(one)).status).toBe(409);
  }, nativeSave(async (file) => {
    path = file;
    if (result === 'failed') throw new Error(`Native failure: ${file}`);
    return 'cancelled';
  }), seen.resolve);
});

test('back-to-back final chunks reserve only one picker before temporary work can start', async () => {
  const events: GallerySaveEvent[] = [];
  let pickers = 0;
  const gallery = new GalleryService(nativeSave(async () => { pickers++; return 'saved'; }), (event) => events.push(event));
  const [one] = upload(png());
  const [other] = upload(png());
  const first = gallery.save(one);
  const second = gallery.save(other);
  const stopping = gallery.shutdown();
  expect(await first).toEqual({ next: null });
  await expect(second).rejects.toMatchObject({ status: 409 });
  await stopping;
  expect(pickers).toBe(0);
  expect(events).toEqual([{ id: one.id, result: 'failed' }]);
});

test('shutdown aborts an active native picker, removes its temporary PNG and prevents new uploads', async () => {
  const started = deferred<string>();
  const seen = deferred<GallerySaveEvent>();
  let aborted = false;
  await fixture(async ({ gallery, save, post }) => {
    const [one] = upload(png());
    expect(await (await save(one)).json()).toEqual({ next: null });
    const path = await started.promise;
    await gallery.shutdown();
    expect(aborted).toBe(true);
    expect(await stat(dirname(path)).catch(() => null)).toBeNull();
    expect(await seen.promise).toEqual({ id: one.id, result: 'failed' });
    const [next] = upload(png());
    expect((await save(next)).status).toBe(503);
    expect((await post(next)).status).toBe(503);
  }, nativeSave((path, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { aborted = true; reject(signal.reason); }, { once: true });
    started.resolve(path);
  })), seen.resolve);
});
