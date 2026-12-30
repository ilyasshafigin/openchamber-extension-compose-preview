import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCliExecutable, RunManager } from '../service/manager';
import { selectPreviews, type PreviewRecord } from '../service/discovery';
import { createApi } from '../service/http';
import { NativeImageError, type NativeImageActions } from '../service/native-images';
import type { RunSnapshot } from '../shared/protocol';

const roots: string[] = [];
const managers: RunManager[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
afterEach(async () => {
  for (const manager of managers.splice(0)) manager.shutdown();
  await sleep(130);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture(extra: Record<string, unknown> = {}, nativeActions?: NativeImageActions) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'compose-backend-')));
  roots.push(root);
  const directory = join(root, 'project with spaces'), dataDir = join(root, 'runtime');
  mkdirSync(directory);
  const path = join(directory, 'Selected.kt'), other = join(directory, 'Other.kt');
  writeFileSync(path, '// synthetic'); writeFileSync(other, '// synthetic');
  const png = join(root, 'capture.png');
  writeFileSync(png, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(300_000)]));
  const row = (id: string, sourceFile = 'Selected.kt'): PreviewRecord => ({ id, module: 'deep:feature', projectDirectory: directory, sourceFile, functionName: 'SameName' });
  const log = join(root, 'argv.jsonl'), observed = join(root, 'observed.json'), heartbeat = join(root, 'heartbeat');
  const config = { log, observed, heartbeat, list: [row('base-a'), row('composed-b'), row('other', 'Other.kt')], show: [{ ...row('base-a'), captures: [{ pngPath: png, parameterLabel: 'one', parameterRowId: 'base-a_1' }, { pngPath: png, parameterLabel: 'two', advanceTimeMillis: 20 }] }, { ...row('composed-b'), params: { name: 'Dark', group: 'Composed' }, captures: [{ pngPath: png }] }], ...extra };
  const configPath = join(root, 'config.json');
  writeFileSync(configPath, JSON.stringify(config));
  const nativeCalls: { action: string; path: string }[] = [];
  const nativeImageActions: NativeImageActions = nativeActions ?? {
    capabilities: () => ({ copyPng: true, revealInFinder: true }),
    copyPng: async (path) => { nativeCalls.push({ action: 'copy', path }); },
    revealInFinder: async (path) => { nativeCalls.push({ action: 'reveal', path }); },
  };
  const manager = new RunManager({ dataDir, testCommand: { executable: process.execPath, prefix: [fileURLToPath(new URL('./fake-cli.mjs', import.meta.url)), configPath] }, cancelGraceMs: 70, nativeImageActions });
  managers.push(manager);
  return { manager, root, directory, path, other, row, config, configPath, dataDir, log, observed, heartbeat, nativeCalls };
}
async function finished(manager: RunManager, id = 'run'): Promise<RunSnapshot> {
  for (let count = 0; count < 300; count++) {
    const snapshot = manager.get(id);
    if (!['discovering', 'rendering'].includes(snapshot.status)) return snapshot;
    await sleep(15);
  }
  throw new Error('Fake CLI timed out');
}
describe('Exact discovery', () => {
  test('identical names and composed records are selected only by source', () => {
    const f = fixture();
    expect(selectPreviews(f.config.list as PreviewRecord[], f.path).map((row) => row.id)).toEqual(['base-a', 'composed-b']);
  });
  test('ambiguous modules and missing metadata are rejected', () => {
    const f = fixture();
    expect(() => selectPreviews([f.row('a'), { ...f.row('b'), module: ':another' }], f.path)).toThrow('ambiguous');
    expect(() => selectPreviews([{ ...f.row('a'), sourceFile: null } as unknown as PreviewRecord], f.path)).toThrow('mapping');
    expect(() => selectPreviews([f.row('a'), f.row('a', 'Other.kt')], f.path)).toThrow('ambiguous');
  });
  test('empty and multiline IDs are rejected', () => {
    const f = fixture();
    for (const id of ['', ' ', 'a\nb']) expect(() => selectPreviews([f.row(id)], f.path)).toThrow('ID');
  });
});
test('CLI selection prefers compose-render in either location and falls back to compose-preview', () => {
  const home = mkdtempSync(join(tmpdir(), 'compose-cli-'));
  roots.push(home);
  const pathBin = join(home, 'path-bin'), localBin = join(home, '.local', 'bin');
  mkdirSync(pathBin); mkdirSync(localBin, { recursive: true });
  expect(() => findCliExecutable(pathBin, home)).toThrow(/compose-render.*compose-preview/);

  const legacy = join(pathBin, 'compose-preview');
  writeFileSync(legacy, '', { mode: 0o700 });
  expect(findCliExecutable(pathBin, home)).toBe(legacy);
  expect(findCliExecutable(relative(process.cwd(), pathBin), home)).toBe(legacy);

  const localModern = join(localBin, 'compose-render'), pathModern = join(pathBin, 'compose-render');
  writeFileSync(localModern, '', { mode: 0o700 });
  expect(findCliExecutable(pathBin, home)).toBe(localModern);
  writeFileSync(pathModern, '', { mode: 0o700 });
  expect(findCliExecutable(pathBin, home)).toBe(pathModern);
});

describe('Fake CLI execution', () => {
  test('exact immutable filters, arguments with spaces, and all captures', async () => {
    const f = fixture();
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    const result = await finished(f.manager);
    expect(result.status).toBe('succeeded');
    expect(result.captures).toHaveLength(3);
    expect(result.captures[1].label).toContain('two');
    expect(result.captures[2].label).toContain('Composed');
    expect(result.progress).toEqual({ done: 2, total: 2 });
    const observed = JSON.parse(readFileSync(f.observed, 'utf8'));
    expect(observed.ids).toBe('base-a\ncomposed-b\n');
    expect(observed.filters).toBe('=base-a\n=composed-b\n');
    expect(statSync(observed.anchored).mode & 0o777).toBe(0o400);
    expect(observed.args).toContain(f.directory);
    expect(observed.args).toContain('--no-auto-inject');
    expect(observed.args).not.toContain('--filter');
    expect(result.commands.map((c) => c.phase)).toEqual(['list', 'show']);
    expect(result.commands[0].argv).toContain('--no-auto-inject');
  });
  test('a nonzero exit code is not treated as success when PNGs exist', async () => {
    const f = fixture({ showExit: 2, stderr: 'synthetic renderer error' });
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    const result = await finished(f.manager);
    expect(result.status).toBe('failed');
    expect(result.captures.every((c) => c.available)).toBe(true);
    expect(result.commands.at(-1)?.exitCode).toBe(2);
    expect(result.commands.at(-1)?.stderr).toBe('synthetic renderer error');
  });
  test('PNG path is relative to the project, not the module, and survives restoration', async () => {
    const f = fixture();
    const moduleDirectory = join(f.directory, 'module with spaces');
    const renders = join(moduleDirectory, 'build', 'compose-previews', 'renders');
    mkdirSync(renders, { recursive: true });
    const path = join(moduleDirectory, 'Selected.kt');
    writeFileSync(path, '// synthetic');
    const png = join(renders, 'preview with spaces.png');
    writeFileSync(png, readFileSync(join(f.root, 'capture.png')));
    const row = { ...f.row('base-a'), projectDirectory: moduleDirectory };
    writeFileSync(f.configPath, JSON.stringify({ ...f.config, list: [row], show: [{ ...row, captures: [{ pngPath: png }] }] }));
    f.manager.start({ id: 'run', directory: f.directory, path });
    const expected = join('module with spaces', 'build', 'compose-previews', 'renders', 'preview with spaces.png');
    const before = await finished(f.manager);
    expect(before.captures[0].projectRelativePath).toBe(expected);
    await f.manager.copyPng('run', before.captures[0].id);
    await f.manager.revealInFinder('run', before.captures[0].id);
    expect(f.nativeCalls.every((call) => call.path === realpathSync(png))).toBe(true);
    expect(f.manager.get('run')).toEqual(before);
    const restored = new RunManager({ dataDir: f.dataDir }); managers.push(restored);
    expect(restored.get('run').captures[0].projectRelativePath).toBe(expected);
  });
  test('list PNG is not used and empty captures and missing rows are visible', async () => {
    const f = fixture();
    writeFileSync(f.configPath, JSON.stringify({ ...f.config, show: [{ ...f.row('base-a'), pngPath: join(f.root, 'capture.png'), captures: [] }] }));
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    const result = await finished(f.manager);
    expect(result.status).toBe('failed');
    expect(result.captures).toHaveLength(2);
    expect(result.captures.every((c) => !c.available)).toBe(true);
    expect(result.captures.every((c) => c.projectRelativePath === undefined)).toBe(true);
  });
  test('a file without previews does not invoke show', async () => {
    const f = fixture({ list: [], listExit: 3 });
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    expect((await finished(f.manager)).status).toBe('empty');
    expect(existsSync(f.observed)).toBe(false);
  });
  test('a UTF-8 ID is preserved across process chunk boundaries', async () => {
    const f = fixture();
    const row = f.row('preview-é');
    writeFileSync(f.configPath, JSON.stringify({ ...f.config, splitUtf8: true, list: [row], show: [{ ...row, captures: [{ pngPath: join(f.root, 'capture.png') }] }] }));
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    expect((await finished(f.manager)).status).toBe('succeeded');
    expect(JSON.parse(readFileSync(f.observed, 'utf8')).filters).toBe('=preview-é\n');
  });
  test('invalid paths are rejected before any commands run', () => {
    const f = fixture();
    const outside = join(f.root, 'Outside.kt'); writeFileSync(outside, '');
    for (const path of [f.directory, join(f.directory, 'missing.kt'), join(f.directory, 'Foo.java'), outside]) {
      expect(() => f.manager.start({ id: 'bad', directory: f.directory, path })).toThrow();
    }
    expect(existsSync(f.log)).toBe(false);
  });
  test('a missing executable produces a visible error without discovery', async () => {
    const f = fixture();
    const manager = new RunManager({ dataDir: join(f.root, 'missing-tool'), testCommand: { executable: join(f.root, 'does-not-exist'), prefix: [] } });
    managers.push(manager);
    manager.start({ id: 'run', directory: f.directory, path: f.path });
    const result = await finished(manager);
    expect(result.status).toBe('failed');
    expect(result.commands[0].stderr.length).toBeGreaterThan(0);
    expect(existsSync(f.log)).toBe(false);
  });
  test('a non-ASCII filter path prevents show before rendering', async () => {
    const f = fixture();
    const manager = new RunManager({ dataDir: join(f.root, 'runtime-é'), testCommand: { executable: process.execPath, prefix: [fileURLToPath(new URL('./fake-cli.mjs', import.meta.url)), f.configPath] } });
    managers.push(manager);
    manager.start({ id: 'run', directory: f.directory, path: f.path });
    expect((await finished(manager)).error).toContain('ASCII');
    expect(existsSync(f.observed)).toBe(false);
  });
  test('a nonzero list with stale non-empty data does not allow show', async () => {
    const f = fixture({ listExit: 1 });
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    expect((await finished(f.manager)).status).toBe('failed');
    expect(existsSync(f.observed)).toBe(false);
  });
  test('a result from another source is rejected', async () => {
    const f = fixture();
    writeFileSync(f.configPath, JSON.stringify({ ...f.config, show: [f.row('base-a', 'Other.kt')] }));
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    expect((await finished(f.manager)).error).toContain('outside the selected');
  });
  test('cancellation kills its own process group and retains exact filters', async () => {
    const f = fixture({ hang: true });
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    for (let i = 0; i < 200 && !existsSync(f.heartbeat); i++) await sleep(15);
    expect(existsSync(f.heartbeat)).toBe(true);
    const observed = JSON.parse(readFileSync(f.observed, 'utf8'));
    expect(f.manager.cancel('run').status).toBe('cancelled');
    await sleep(180);
    const size = statSync(f.heartbeat).size;
    await sleep(100);
    expect(statSync(f.heartbeat).size).toBe(size);
    expect(existsSync(observed.raw)).toBe(true); expect(existsSync(observed.anchored)).toBe(true);
  });
});
describe('Local HTTP routes', () => {
  test('settings route authenticates and reads current native settings on each request', async () => {
    const f = fixture();
    let value = 'false', reads = 0, fail = false;
    const server = createApi(f.manager, 'test-token', undefined, async () => {
      reads++;
      if (fail) throw new Error('Settings unavailable');
      return { 'show-preview-ids': value };
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture port');
    const url = `http://127.0.0.1:${address.port}/settings`;
    try {
      expect((await fetch(url)).status).toBe(401);
      expect(reads).toBe(0);
      const get = () => fetch(url, { headers: { authorization: 'Bearer test-token' } });
      expect(await (await get()).json()).toEqual({ 'show-preview-ids': 'false' });
      value = 'true';
      expect(await (await get()).json()).toEqual({ 'show-preview-ids': 'true' });
      expect(reads).toBe(2);
      fail = true;
      expect((await get()).status).toBe(500);
    } finally { server.close(); }
  });
  test('authorization, idempotency, image registry, and restoration', async () => {
    const f = fixture();
    const server = createApi(f.manager, 'test-token');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture port');
    const base = `http://127.0.0.1:${address.port}`;
    const request = (path: string, method = 'GET', value?: unknown) => fetch(base + path, { method, headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' }, ...(value ? { body: JSON.stringify(value) } : {}) });
    try {
      expect((await fetch(base + '/health')).status).toBe(401);
      expect((await fetch(base + '/runs/run')).status).toBe(401);
      expect((await fetch(base + '/runs', { method: 'POST', body: '{}' })).status).toBe(401);
      expect((await request('/health')).status).toBe(200);
      expect((await fetch(base + '/capabilities')).status).toBe(401);
      expect(await (await request('/capabilities')).json()).toEqual({ copyPng: true, revealInFinder: true });
      const input = { id: 'run', directory: f.directory, path: f.path };
      expect((await request('/runs', 'POST', input)).status).toBe(202);
      expect((await request('/runs', 'POST', input)).status).toBe(202);
      expect((await request('/runs', 'POST', { ...input, path: f.other })).status).toBe(409);
      expect((await request('/runs', 'POST', { ...input, id: 'overlap' })).status).toBe(409);
      const result = await finished(f.manager);
      const snapshot = await (await request('/runs/run')).json() as RunSnapshot;
      expect(snapshot.version).toBe(result.version);
      expect(snapshot.captures).toEqual(result.captures);
      const image = result.captures[0].id;
      for (const action of ['copy', 'reveal']) {
        expect((await fetch(`${base}/runs/run/images/${image}/${action}`, { method: 'POST' })).status).toBe(401);
        expect((await request(`/runs/run/images/unknown/${action}`, 'POST')).status).toBe(404);
        expect((await request(`/runs/missing/images/${image}/${action}`, 'POST')).status).toBe(404);
      }
      expect(f.nativeCalls).toHaveLength(0);
      for (const action of ['copy', 'reveal']) {
        const response = await request(`/runs/run/images/${image}/${action}`, 'POST', { path: '/ignored/untrusted.png', script: 'ignored' });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true });
      }
      expect(f.nativeCalls).toEqual([{ action: 'copy', path: realpathSync(join(f.root, 'capture.png')) }, { action: 'reveal', path: realpathSync(join(f.root, 'capture.png')) }]);
      expect(f.manager.get('run')).toEqual(result);
      const chunk = await (await request(`/runs/run/images/${image}`)).json() as { data: string; next: number; total: number };
      expect(Buffer.from(chunk.data, 'base64').length).toBe(192 * 1024);
      expect(chunk.next).toBe(192 * 1024);
      expect((await request('/runs/run/images/unknown')).status).toBe(404);
      expect((await request(`/runs/run/images/${image}?offset=-1`)).status).toBe(400);
      expect((await request('/runs/run/cancel', 'POST')).status).toBe(200);
      expect((await request('/runs', 'POST', { ...input, id: '../escape' })).status).toBe(400);
      const persisted = JSON.parse(readFileSync(join(f.dataDir, 'run.json'), 'utf8'));
      persisted.snapshot.status = 'rendering';
      writeFileSync(join(f.dataDir, 'run.json'), JSON.stringify(persisted));
      const restored = new RunManager({ dataDir: f.dataDir }); managers.push(restored);
      expect(restored.get('run').status).toBe('interrupted');
      expect(restored.get('run').version).toBeGreaterThan(result.version);
      expect(restored.image('run', image, 0).total).toBe(chunk.total);
    } finally { await new Promise<void>((resolve, reject) => server.close((e) => e ? reject(e) : resolve())); }
  });
  test('native action errors and unsupported systems return JSON without changing the run', async () => {
    let unsupported = false;
    const f = fixture({}, {
      capabilities: () => ({ copyPng: !unsupported, revealInFinder: !unsupported }),
      copyPng: async () => { throw new NativeImageError(unsupported ? 501 : 502, unsupported ? 'Unavailable' : 'synthetic native failure'); },
      revealInFinder: async () => { throw new NativeImageError(501, 'Unavailable'); },
    });
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    const before = await finished(f.manager);
    const server = createApi(f.manager, 'test-token');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture port');
    const base = `http://127.0.0.1:${address.port}/runs/run/images/${before.captures[0].id}`;
    try {
      const failed = await fetch(`${base}/copy`, { method: 'POST', headers: { authorization: 'Bearer test-token' } });
      expect(failed.status).toBe(502);
      expect(await failed.json()).toEqual({ error: 'synthetic native failure' });
      unsupported = true;
      for (const action of ['copy', 'reveal']) {
        const response = await fetch(`${base}/${action}`, { method: 'POST', headers: { authorization: 'Bearer test-token' } });
        expect(response.status).toBe(501);
        expect(await response.json()).toEqual({ error: 'Unavailable' });
      }
      expect(f.manager.get('run')).toEqual(before);
    } finally { await new Promise<void>((resolve, reject) => server.close((e) => e ? reject(e) : resolve())); }
  });
  test('a deleted, replaced, or oversized PNG is not passed to the native executor', async () => {
    const f = fixture();
    f.manager.start({ id: 'run', directory: f.directory, path: f.path });
    const before = await finished(f.manager), image = before.captures[0].id;
    const png = join(f.root, 'capture.png');
    for (const bytes of [Buffer.alloc(10), Buffer.alloc(16 * 1024 * 1024 + 1)]) {
      writeFileSync(png, bytes);
      await expect(f.manager.copyPng('run', image)).rejects.toMatchObject({ status: 404 });
      await expect(f.manager.revealInFinder('run', image)).rejects.toMatchObject({ status: 404 });
    }
    rmSync(png);
    await expect(f.manager.copyPng('run', image)).rejects.toMatchObject({ status: 404 });
    expect(f.nativeCalls).toHaveLength(0);
    expect(f.manager.get('run')).toEqual(before);
  });
});
