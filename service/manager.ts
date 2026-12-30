import { accessSync, closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ImageCapabilities, RunSnapshot } from '../shared/protocol';
import { parseRows, selectPreviews, sourcePath, type PreviewRecord } from './discovery';
import { ProcessRunner } from './process';
import { MacNativeImageActions, type NativeImageActions } from './native-images';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
interface StoredRun { snapshot: RunSnapshot; images: Record<string, string> }
interface Run extends StoredRun { abort?: AbortController }
export interface ManagerOptions {
  dataDir: string;
  emit?: (id: string, version: number) => void;
  testCommand?: { executable: string; prefix: string[] };
  cancelGraceMs?: number;
  nativeImageActions?: NativeImageActions;
}
export function findCliExecutable(path: string | undefined, home: string): string {
  const directories = [...(path ?? '').split(delimiter), join(home, '.local', 'bin')];
  for (const name of ['compose-render', 'compose-preview']) {
    for (const dir of directories) {
      if (!dir) continue;
      const executable = resolve(dir, name);
      try { accessSync(executable, constants.X_OK); if (statSync(executable).isFile()) return executable; } catch { /* Try the next candidate. */ }
    }
  }
  throw new Error('Neither compose-render nor compose-preview was found in PATH or ~/.local/bin. Install the CLI separately.');
}

const active = (run: Run) => ['discovering', 'rendering'].includes(run.snapshot.status);
export class RunManager {
  private runs = new Map<string, Run>();
  private runner: ProcessRunner;
  private nativeImageActions: NativeImageActions;
  private notifyTimer?: ReturnType<typeof setTimeout>;
  private pending = new Set<string>();
  constructor(private options: ManagerOptions) {
    mkdirSync(options.dataDir, { recursive: true, mode: 0o700 });
    this.runner = new ProcessRunner(options.cancelGraceMs);
    this.nativeImageActions = options.nativeImageActions ?? new MacNativeImageActions();
    for (const name of readdirSync(options.dataDir)) {
      if (!/^[a-zA-Z0-9_-]+\.json$/.test(name)) continue;
      try {
        const stored: StoredRun = JSON.parse(readFileSync(join(options.dataDir, name), 'utf8'));
        if (!stored.snapshot?.id || !stored.images) continue;
        const run: Run = stored;
        this.runs.set(run.snapshot.id, run);
        if (active(run)) {
          run.snapshot.status = 'interrupted';
          run.snapshot.message = 'The service restarted. Already started Gradle work may continue; retry the run manually.';
          this.update(run);
        }
      } catch { /* Incomplete or unsupported state files are not executed. */ }
    }
  }
  private update(run: Run) {
    run.snapshot.version++;
    const file = join(this.options.dataDir, `${run.snapshot.id}.json`);
    writeFileSync(`${file}.tmp`, JSON.stringify({ snapshot: run.snapshot, images: run.images }), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
    this.pending.add(run.snapshot.id);
    this.notifyTimer ??= setTimeout(() => {
      this.notifyTimer = undefined;
      // Limit the entire service, not each run separately, to 10 events/s.
      const id = this.pending.values().next().value as string | undefined;
      if (id) {
        this.pending.delete(id);
        const current = this.runs.get(id);
        if (current) this.options.emit?.(id, current.snapshot.version);
      }
      if (this.pending.size) this.scheduleNotification();
    }, 100);
  }
  private scheduleNotification() {
    this.notifyTimer ??= setTimeout(() => {
      this.notifyTimer = undefined;
      const id = this.pending.values().next().value as string | undefined;
      if (id) {
        this.pending.delete(id);
        const run = this.runs.get(id);
        if (run) this.options.emit?.(id, run.snapshot.version);
      }
      if (this.pending.size) this.scheduleNotification();
    }, 100);
  }
  get(id: string): RunSnapshot {
    const run = this.runs.get(id);
    if (!run) throw new ApiError(404, 'Run not found');
    const snapshot = structuredClone(run.snapshot);
    for (const capture of snapshot.captures) {
      const pngPath = run.images[capture.id];
      if (capture.available && typeof pngPath === 'string') capture.projectRelativePath = relative(snapshot.directory, pngPath);
    }
    return snapshot;
  }
  start(input: { id: string; directory: string; path: string }): RunSnapshot {
    if (!input || typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(input.id)) throw new ApiError(400, 'Invalid run ID');
    if (typeof input.directory !== 'string' || !isAbsolute(input.directory) || typeof input.path !== 'string' || !isAbsolute(input.path) || !input.path.endsWith('.kt')) throw new ApiError(400, 'An existing Kotlin file and open project directory are required');
    let directory: string, path: string;
    try {
      directory = realpathSync(input.directory);
      path = realpathSync(input.path);
      const rel = relative(directory, path);
      if (!statSync(directory).isDirectory() || !statSync(path).isFile() || !path.endsWith('.kt') || !rel || rel === '..' || rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || isAbsolute(rel)) throw new Error();
    } catch { throw new ApiError(400, 'The file is unavailable or outside the open project'); }
    const existing = this.runs.get(input.id);
    if (existing) {
      if (existing.snapshot.directory !== directory || existing.snapshot.path !== path) throw new ApiError(409, 'The ID is already used for another file');
      return this.get(input.id);
    }
    for (const run of this.runs.values()) {
      if (run.abort && run.snapshot.directory === directory && run.snapshot.path === path) throw new ApiError(409, 'A run is already in progress for this file');
    }
    const run: Run = {
      snapshot: { id: input.id, directory, path, version: 0, status: 'discovering', message: 'Discovering previews through Gradle; images are not generated yet.', progress: { done: 0, total: 0 }, captures: [], commands: [] },
      images: {}, abort: new AbortController(),
    };
    this.runs.set(input.id, run);
    this.update(run);
    void this.execute(run);
    return this.get(input.id);
  }
  cancel(id: string): RunSnapshot {
    const run = this.runs.get(id);
    if (!run) throw new ApiError(404, 'Run not found');
    if (active(run)) {
      run.abort?.abort();
      run.snapshot.status = 'cancelled';
      run.snapshot.message = 'Run cancelled. Already started Gradle work may continue; exact filter files have been retained.';
      this.update(run);
    }
    return this.get(id);
  }
  shutdown() {
    for (const run of this.runs.values()) if (active(run)) this.cancel(run.snapshot.id);
    if (this.notifyTimer) clearTimeout(this.notifyTimer);
  }
  private executable() {
    if (this.options.testCommand) return this.options.testCommand;
    return { executable: findCliExecutable(process.env.PATH, homedir()), prefix: [] };
  }
  private async execute(run: Run) {
    const s = run.snapshot;
    try {
      const command = this.executable();
      const invoke = async (phase: string, args: string[]) => {
        const output = await this.runner.run(command.executable, [...command.prefix, ...args], phase, s.directory, run.abort!.signal);
        const { stdout, ...result } = output;
        s.commands.push(result);
        this.update(run);
        return output;
      };
      const list = await invoke('list', ['list', '--json', '--no-auto-inject', '--project', s.directory]);
      if (run.abort!.signal.aborted) return;
      if (list.exitCode !== 0 && list.exitCode !== 3) throw new Error('Preview discovery failed. Check the module configuration and command output.');
      const rows = parseRows(list.stdout);
      if (list.exitCode === 3 && rows.length) throw new Error('The CLI returned non-empty data on a discovery error');
      const selected = selectPreviews(rows, s.path);
      if (!selected.length) {
        s.status = 'empty'; s.message = 'No previews were found in the selected file.'; this.update(run); return;
      }
      s.module = selected[0].module;
      const ids = [...new Set(selected.map((row) => row.id))];
      const runDir = join(this.options.dataDir, `${s.id}-${randomUUID()}`);
      if (!/^[\x20-\x7e]+$/.test(runDir)) throw new Error('The exact filter file path must contain only ASCII characters. Set OPENCHAMBER_SERVICE_DATA_DIR to an external directory with such a path.');
      mkdirSync(runDir, { mode: 0o700 });
      const raw = join(runDir, 'ids.txt'), anchored = join(runDir, 'filter.txt');
      // Files are intentionally retained: separate Gradle work may outlive the CLI.
      writeFileSync(raw, ids.join('\n') + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o400 });
      writeFileSync(anchored, ids.map((id) => `=${id}`).join('\n') + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o400 });
      s.status = 'rendering'; s.message = 'Rendering only the discovered IDs from the selected file.'; s.progress.total = ids.length; this.update(run);
      const show = await invoke('show', ['show', '--project', s.directory, '--module', s.module, '--json', '--no-auto-inject', '--id-file', raw, `--gradle-arg=-PcomposePreview.idFilterFile=${anchored}`]);
      if (show.stdout.trim()) await this.collect(run, parseRows(show.stdout), selected);
      if (run.abort!.signal.aborted) { this.update(run); return; }
      const failed = show.exitCode !== 0 || !!show.signal || s.captures.some((capture) => !capture.available || capture.error) || !s.captures.length;
      s.status = failed ? 'failed' : 'succeeded';
      s.message = failed ? 'Rendering failed; available images were retained separately from the command result.' : 'Rendering completed. The CLI may have used its own cache.';
      this.update(run);
    } catch (error) {
      if (run.abort?.signal.aborted) return;
      s.status = 'failed'; s.error = error instanceof Error ? error.message : String(error); s.message = s.error; this.update(run);
    } finally { run.abort = undefined; }
  }
  private async collect(run: Run, rows: PreviewRecord[], selected: PreviewRecord[]) {
    const ids = new Set(selected.map((row) => row.id));
    const seen = new Set<string>();
    for (const row of rows) {
      if (!ids.has(row.id) || row.module !== run.snapshot.module || sourcePath(row) !== run.snapshot.path) throw new Error('The CLI returned a result outside the selected file or IDs');
      seen.add(row.id);
      const captures = Array.isArray(row.captures) && row.captures.length ? row.captures : [{ pngPath: null }];
      for (const [index, value] of captures.entries()) {
        const capture = value as Record<string, unknown>;
        const id = randomUUID();
        const params = row.params && typeof row.params === 'object' ? row.params as Record<string, unknown> : {};
        const label = [row.functionName ?? row.id, params.name, params.group, capture.parameterLabel ?? capture.parameterRowId,
          capture.advanceTimeMillis != null ? `${capture.advanceTimeMillis} ms` : undefined,
          capture.scroll != null ? JSON.stringify(capture.scroll) : undefined, `#${index + 1}`].filter(Boolean).join(' · ');
        let error = typeof capture.error === 'string' ? capture.error : typeof row.error === 'string' ? row.error : undefined;
        const png = capture.pngPath;
        let available = false;
        if (typeof png === 'string' && isAbsolute(png)) {
          try {
            const canonical = this.validatePng(png);
            run.images[id] = canonical; available = true;
          } catch (e) { error = e instanceof Error ? e.message : 'PNG unavailable'; }
        } else error ??= 'The image is missing from the CLI result';
        run.snapshot.captures.push({ id, previewId: row.id, label, available, ...(error ? { error } : {}) });
      }
    }
    for (const id of ids) if (!seen.has(id)) run.snapshot.captures.push({ id: randomUUID(), previewId: id, label: id, available: false, error: 'The CLI did not return a result for the preview' });
    run.snapshot.progress.done = seen.size;
  }
  capabilities(): ImageCapabilities { return this.nativeImageActions.capabilities(); }
  async copyPng(id: string, imageId: string): Promise<void> {
    await this.nativeImageActions.copyPng(this.registeredPng(id, imageId));
  }
  async revealInFinder(id: string, imageId: string): Promise<void> {
    await this.nativeImageActions.revealInFinder(this.registeredPng(id, imageId));
  }
  private validatePng(path: string): string {
    const canonical = realpathSync(path), fd = openSync(canonical, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.size > 16 * 1024 * 1024 || info.size < 8) throw new Error('Invalid PNG size (limit 16 MiB)');
      const signature = Buffer.alloc(8);
      if (readSync(fd, signature, 0, 8, 0) !== 8 || !signature.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw new Error('The file is not a PNG');
      return canonical;
    } finally { closeSync(fd); }
  }
  private registeredPng(id: string, imageId: string): string {
    const run = this.runs.get(id);
    if (!run) throw new ApiError(404, 'Run not found');
    const path = Object.hasOwn(run.images, imageId) ? run.images[imageId] : undefined;
    if (!path) throw new ApiError(404, 'Image not found');
    try { return this.validatePng(path); }
    catch { throw new ApiError(404, 'The image is no longer available or is not a PNG of an allowed size'); }
  }
  image(id: string, imageId: string, offset: number) {
    const run = this.runs.get(id);
    if (!run) throw new ApiError(404, 'Run not found');
    const path = Object.hasOwn(run.images, imageId) ? run.images[imageId] : undefined;
    if (!path) throw new ApiError(404, 'Image not found');
    if (!Number.isSafeInteger(offset) || offset < 0) throw new ApiError(400, 'Invalid offset');
    try {
      const info = statSync(path);
      if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error();
      if (offset > info.size) throw new ApiError(400, 'Offset is outside the image');
      const bytes = readFileSync(path);
      const end = Math.min(offset + 192 * 1024, bytes.length);
      return { data: bytes.subarray(offset, end).toString('base64'), offset, next: end < bytes.length ? end : null, total: bytes.length, mime: 'image/png' as const };
    } catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(404, 'The image is no longer available'); }
  }
}
