import { spawn } from 'node:child_process';
import { lstat, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { FileSearchResult, FileSearchScope, PreviewFile } from '../shared/protocol';
import { ApiError } from './manager';

const limit = 20;
const maxOutput = 8 * 1024 * 1024;
const searchTimeout = 15_000;
const camelWord = /[A-Z]+(?=[A-Z][a-z]|$)|[A-Z]?[a-z]+|[0-9]+/g;

function score(file: string, query: string): number {
  const q = query.toLowerCase();
  const name = basename(file);
  const stem = name.replace(/\.[^.]+$/, '');
  const lower = file.toLowerCase();
  if (name.toLowerCase() === q || stem.toLowerCase() === q || lower === q) return 0;
  if (lower.includes(q)) return 1;
  const words = (stem.match(camelWord) ?? []).map((word) => word.toLowerCase());
  const parts = query.match(camelWord) ?? [];
  if (parts.length > 1 && parts.join('') === query &&
    words.some((_, start) => parts.every((part, index) => words[start + index]?.startsWith(part.toLowerCase())))) return 2;
  return words.map((word) => word[0]).join('').includes(q) ? 3 : Infinity;
}

async function listFiles(root: string, scope: FileSearchScope): Promise<{ entries: string[]; limited: boolean }> {
  const args = ['--files', '--null', '--no-config', '--no-follow', '--no-messages',
    ...(scope === 'all' ? ['--glob', '*.kt'] : []), '--glob', '!.git', '--glob', '!.git/**',
    ...(scope === 'all' ? ['--hidden', '--no-ignore'] : []), '--', '.'];
  return new Promise((resolveResult, reject) => {
    const child = spawn('rg', args, { cwd: root, shell: false, stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    let size = 0, limited = false, missing = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      child.kill();
      killTimer = setTimeout(() => child.kill('SIGKILL'), 250);
    };
    const timer = setTimeout(() => { if (!limited) stop(); limited = true; }, searchTimeout);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxOutput) {
        if (!limited) stop();
        limited = true;
      } else chunks.push(chunk);
    });
    child.on('error', (error: NodeJS.ErrnoException) => { missing = error.code === 'ENOENT'; });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      if (missing) return reject(new ApiError(500, 'File search requires ripgrep (rg). Install ripgrep and ensure rg is on PATH; you can still enter a file path manually.'));
      if (code !== 0 && code !== 1 && !limited) return reject(new ApiError(500, 'File search failed. Check that ripgrep (rg) can run.'));
      const output = Buffer.concat(chunks).toString('utf8');
      const entries = output.split('\0');
      entries.pop(); // Discard the terminator or a partial final path.
      resolveResult({ entries, limited });
    });
  });
}

async function projectRoot(directory: unknown): Promise<string> {
  if (typeof directory !== 'string' || !isAbsolute(directory)) throw new ApiError(400, 'An open project directory is required');
  try {
    const root = await realpath(directory);
    if (!(await stat(root)).isDirectory()) throw new Error();
    return root;
  } catch { throw new ApiError(400, 'The project directory is unavailable'); }
}

async function fileInProject(root: string, path: string): Promise<PreviewFile> {
  const canonical = await realpath(path);
  const rel = relative(root, canonical);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) || !canonical.endsWith('.kt') || !(await stat(canonical)).isFile()) throw new Error();
  return { path: canonical, relativePath: rel.split(sep).join('/') };
}

export async function resolveFile(input: unknown): Promise<PreviewFile> {
  if (!input || typeof input !== 'object') throw new ApiError(400, 'A file path is required');
  const { directory, path } = input as { directory?: unknown; path?: unknown };
  if (typeof path !== 'string' || !path || !path.endsWith('.kt')) throw new ApiError(400, 'An existing Kotlin file is required');
  const root = await projectRoot(directory);
  try { return await fileInProject(root, resolve(root, path)); }
  catch { throw new ApiError(400, 'The file is unavailable or outside the open project'); }
}

export async function searchFiles(input: unknown): Promise<FileSearchResult> {
  if (!input || typeof input !== 'object') throw new ApiError(400, 'A search query is required');
  const { directory, query, scope = 'project' } = input as { directory?: unknown; query?: unknown; scope?: unknown };
  if (typeof query !== 'string') throw new ApiError(400, 'A search query is required');
  if (scope !== 'project' && scope !== 'all') throw new ApiError(400, 'Invalid file search scope');
  const root = await projectRoot(directory);
  if (!query) return { files: [], limited: false };
  const result = await listFiles(root, scope);
  const candidates = result.entries.flatMap((entry) => {
    const path = resolve(root, entry);
    const rel = relative(root, path);
    if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) ||
      rel.split(sep).includes('.git') || !rel.endsWith('.kt')) return [];
    const rank = score(rel.split(sep).join('/'), query);
    return Number.isFinite(rank) ? [{ path, rel, rank }] : [];
  });
  candidates.sort((a, b) => a.rank - b.rank || a.rel.localeCompare(b.rel));
  const files: PreviewFile[] = [];
  for (const candidate of candidates) {
    try {
      let current = root;
      for (const part of candidate.rel.split(sep)) {
        current = join(current, part);
        if ((await lstat(current)).isSymbolicLink()) throw new Error();
      }
      const file = await fileInProject(root, candidate.path);
      if (file.relativePath.split('/').includes('.git')) continue;
      files.push(file);
      if (files.length > limit) break;
    } catch { /* Ignore files that disappeared or became unsafe. */ }
  }
  return { files: files.slice(0, limit), limited: result.limited || files.length > limit };
}
