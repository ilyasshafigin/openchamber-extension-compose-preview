import { afterEach, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../service/http';
import { RunManager } from '../service/manager';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'compose-files-')));
  roots.push(root);
  const directory = join(root, 'project with spaces');
  mkdirSync(directory);
  mkdirSync(join(directory, '.git'));
  writeFileSync(join(directory, '.gitignore'), 'build/\nnode_modules/\nignored/\n');
  const manager = new RunManager({ dataDir: join(root, 'data') });
  const server = createApi(manager, 'test-token');
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing server address');
  const request = async (route: string, input: unknown, token = 'test-token') => {
    const response = await fetch(`http://127.0.0.1:${address.port}${route}`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(input),
    });
    return { status: response.status, body: await response.json() as any };
  };
  return { root, directory, request, close: () => { server.close(); manager.shutdown(); } };
}

test('search filters ignored files and directories, ranks matches, and reports the limit', async () => {
  const f = await fixture();
  try {
    mkdirSync(join(f.directory, 'search folder'));
    mkdirSync(join(f.directory, 'build'));
    mkdirSync(join(f.directory, 'node_modules'));
    mkdirSync(join(f.directory, '.hidden'));
    for (let i = 0; i < 22; i++) writeFileSync(join(f.directory, `Search${String(i).padStart(2, '0')}.kt`), '');
    writeFileSync(join(f.directory, 'search folder', 'Other.kt'), '');
    for (const name of ['build', 'node_modules', '.hidden']) writeFileSync(join(f.directory, name, 'Search.kt'), '');
    writeFileSync(join(f.directory, 'Search.java'), '');
    const result = await f.request('/files/search', { directory: f.directory, query: 'SeArCh' });
    expect(result.status).toBe(200);
    expect(result.body.limited).toBe(true);
    expect(result.body.files).toHaveLength(20);
    expect(result.body.files.map((file: any) => file.relativePath)).toEqual(
      ['search folder/Other.kt', ...Array.from({ length: 19 }, (_, i) => `Search${String(i).padStart(2, '0')}.kt`)]
        .sort((a, b) => a.localeCompare(b)),
    );
    const all = await f.request('/files/search', { directory: f.directory, query: 'search', scope: 'all' });
    expect(all.body.limited).toBe(true);
    expect(all.body.files).toHaveLength(20);
    expect(all.body.files.slice(0, 3).map((file: any) => file.relativePath)).toEqual(
      ['.hidden/Search.kt', 'build/Search.kt', 'node_modules/Search.kt'].sort((a, b) => a.localeCompare(b)),
    );
    const pathOnly = await f.request('/files/search', { directory: f.directory, query: 'search folder' });
    expect(pathOnly.body).toEqual({ files: [{ path: join(f.directory, 'search folder', 'Other.kt'), relativePath: 'search folder/Other.kt' }], limited: false });
    mkdirSync(join(f.directory, 'rank folder'));
    writeFileSync(join(f.directory, 'rank folder', 'Other.kt'), '');
    writeFileSync(join(f.directory, 'Rank.kt'), '');
    const ranked = await f.request('/files/search', { directory: f.directory, query: 'rank' });
    expect(ranked.body.files.map((file: any) => file.relativePath)).toEqual(['Rank.kt', 'rank folder/Other.kt']);
  } finally { f.close(); }
});

test('all includes hidden and ignored Kotlin files but excludes .git and symlinks', async () => {
  const f = await fixture();
  try {
    for (const dir of ['.hidden', 'ignored', 'build', 'node_modules', '.git', 'nested/.git']) {
      mkdirSync(join(f.directory, dir), { recursive: true });
      writeFileSync(join(f.directory, dir, 'Scope.kt'), '');
    }
    const outside = join(f.root, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'Scope.kt'), '');
    symlinkSync(outside, join(f.directory, 'linked'));
    symlinkSync(join(outside, 'Scope.kt'), join(f.directory, 'Scope.kt'));
    const project = await f.request('/files/search', { directory: f.directory, query: 'Scope' });
    expect(project.body).toEqual({ files: [], limited: false });
    const all = await f.request('/files/search', { directory: f.directory, query: 'Scope', scope: 'all' });
    expect(all.body.files.map((file: any) => file.relativePath)).toEqual(
      ['.hidden/Scope.kt', 'build/Scope.kt', 'ignored/Scope.kt', 'node_modules/Scope.kt'].sort((a, b) => a.localeCompare(b)),
    );
    expect(all.body.limited).toBe(false);
  } finally { f.close(); }
});

test('search ranks exact name and path, substring, CamelCase prefixes and initials', async () => {
  const f = await fixture();
  try {
    for (const name of ['fooBar.kt', 'FooBarExtra.kt', 'FooBeautifulRabbit.kt', 'FastBigResult.kt']) {
      writeFileSync(join(f.directory, name), '');
    }
    for (const query of ['fooBar', 'FOOBAR.KT', 'fooBar.kt']) {
      const result = await f.request('/files/search', { directory: f.directory, query });
      expect(result.body.files[0].relativePath).toBe('fooBar.kt');
    }
    const ranked = await f.request('/files/search', { directory: f.directory, query: 'FoBa' });
    expect(ranked.body.files.map((file: any) => file.relativePath)).toEqual([
      'fooBar.kt', 'FooBarExtra.kt',
    ]);
    const initials = await f.request('/files/search', { directory: f.directory, query: 'fbr' });
    expect(initials.body.files.map((file: any) => file.relativePath)).toEqual(['FastBigResult.kt', 'FooBeautifulRabbit.kt']);
  } finally { f.close(); }
});

test('missing rg reports installation guidance without disabling path resolution', async () => {
  const f = await fixture();
  const previousPath = process.env.PATH;
  try {
    writeFileSync(join(f.directory, 'Preview.kt'), '');
    process.env.PATH = f.root;
    const result = await f.request('/files/search', { directory: f.directory, query: 'Preview' });
    expect(result.status).toBe(500);
    expect(result.body.error).toContain('Install ripgrep');
    const resolved = await f.request('/files/resolve', { directory: f.directory, path: 'Preview.kt' });
    expect(resolved.status).toBe(200);
  } finally {
    process.env.PATH = previousPath;
    f.close();
  }
});

test('only all scope adds the Kotlin glob before the .git exclusions', async () => {
  const f = await fixture();
  const previousPath = process.env.PATH;
  const previousArgsFile = process.env.ARGS_FILE;
  try {
    const argsFile = join(f.root, 'args');
    const fakeRg = join(f.root, 'rg');
    writeFileSync(fakeRg, '#!/bin/sh\nprintf "%s\\n" "$@" > "$ARGS_FILE"\n');
    chmodSync(fakeRg, 0o755);
    process.env.PATH = f.root;
    process.env.ARGS_FILE = argsFile;
    for (const scope of ['project', 'all']) {
      const result = await f.request('/files/search', { directory: f.directory, query: 'Preview', scope });
      expect(result.status).toBe(200);
      const args = readFileSync(argsFile, 'utf8').trim().split('\n');
      expect(args).toEqual([
        '--files', '--null', '--no-config', '--no-follow', '--no-messages',
        ...(scope === 'all' ? ['--glob', '*.kt'] : []),
        '--glob', '!.git', '--glob', '!.git/**',
        ...(scope === 'all' ? ['--hidden', '--no-ignore'] : []), '--', '.',
      ]);
    }
  } finally {
    process.env.PATH = previousPath;
    if (previousArgsFile === undefined) delete process.env.ARGS_FILE;
    else process.env.ARGS_FILE = previousArgsFile;
    f.close();
  }
});

test('resolve accepts canonical absolute and relative Kotlin paths with spaces and rejects escapes', async () => {
  const f = await fixture();
  try {
    mkdirSync(join(f.directory, 'source folder'));
    const path = join(f.directory, 'source folder', 'My Preview.kt');
    writeFileSync(path, '');
    const expected = { path, relativePath: 'source folder/My Preview.kt' };
    for (const input of [path, 'source folder/My Preview.kt']) {
      const result = await f.request('/files/resolve', { directory: f.directory, path: input });
      expect(result).toEqual({ status: 200, body: expected });
    }
    const outsideDir = `${f.directory}-other`;
    mkdirSync(outsideDir);
    const outside = join(outsideDir, 'Outside.kt');
    writeFileSync(outside, '');
    symlinkSync(outside, join(f.directory, 'Linked.kt'));
    symlinkSync(outsideDir, join(f.directory, 'linked-dir'));
    const bad = [outside, '../project with spaces-other/Outside.kt', 'Linked.kt', 'linked-dir/Outside.kt', 'missing.kt', 'source folder', 'Test.java'];
    for (const path of bad) {
      const result = await f.request('/files/resolve', { directory: f.directory, path });
      expect(result.status).toBe(400);
      expect(typeof result.body.error).toBe('string');
    }
    const search = await f.request('/files/search', { directory: f.directory, query: 'Outside' });
    expect(search.body).toEqual({ files: [], limited: false });
    const linkSearch = await f.request('/files/search', { directory: f.directory, query: 'Linked' });
    expect(linkSearch.body.files).toEqual([]);
  } finally { f.close(); }
});

test('file routes validate requests and require authorization', async () => {
  const f = await fixture();
  try {
    for (const [route, input] of [
      ['/files/search', { directory: f.directory, query: 3 }],
      ['/files/search', { directory: '/not-a-real-project', query: 'x' }],
      ['/files/search', { directory: f.directory, query: 'x', scope: 'unknown' }],
      ['/files/resolve', { directory: f.directory, path: null }],
      ['/files/resolve', null],
      ['/files/resolve', { directory: 'relative', path: 'a.kt' }],
    ] as const) {
      const result = await f.request(route, input);
      expect(result.status).toBe(400);
      expect(typeof result.body.error).toBe('string');
    }
    const result = await f.request('/files/search', { directory: f.directory, query: 'x' }, 'wrong');
    expect(result.status).toBe(401);
  } finally { f.close(); }
});
