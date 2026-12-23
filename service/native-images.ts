import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { GALLERY_SAVE_TIMEOUT_MS, type GallerySaveEvent } from '../shared/gallery';
import type { ImageCapabilities } from '../shared/protocol';

export type NativeSaveResult = Exclude<GallerySaveEvent['result'], 'failed'>;

export interface NativeImageActions {
  capabilities(): ImageCapabilities;
  copyPng(path: string): Promise<void>;
  revealInFinder(path: string): Promise<void>;
  savePng?(path: string, signal: AbortSignal): Promise<NativeSaveResult>;
}
export class NativeImageError extends Error {
  constructor(public status: 501 | 502, message: string) { super(message); }
}
export interface NativeExecOptions {
  shell: false;
  timeout: number;
  maxBuffer: number;
  killSignal: 'SIGKILL';
  signal?: AbortSignal;
}
export type NativeExecutor = (executable: string, args: string[], options: NativeExecOptions) => Promise<string | void>;
interface NativeOptions {
  platform?: string;
  executableAvailable?: (path: string) => boolean;
  execute?: NativeExecutor;
}
const COPY_SCRIPT = `ObjC.import('AppKit');
ObjC.import('Foundation');
function run(argv) {
  const data = $.NSData.dataWithContentsOfFile(argv[0]);
  if (!data || data.isNil()) throw new Error('PNG data is unavailable');
  const pasteboard = $.NSPasteboard.generalPasteboard;
  pasteboard.clearContents;
  if (!pasteboard.setDataForType(data, $.NSPasteboardTypePNG)) throw new Error('PNG clipboard write failed');
}`;
const SAVE_SCRIPT = `ObjC.import('AppKit');
ObjC.import('Foundation');
function run(argv) {
  const data = $.NSData.dataWithContentsOfFile(argv[0]);
  if (!data || data.isNil()) throw new Error('PNG data is unavailable');
  const app = $.NSApplication.sharedApplication;
  app.setActivationPolicy($.NSApplicationActivationPolicyAccessory);
  app.activateIgnoringOtherApps(true);
  const panel = $.NSSavePanel.savePanel;
  panel.nameFieldStringValue = 'compose-previews.png';
  panel.allowedFileTypes = $.NSArray.arrayWithObject($('png'));
  panel.allowsOtherFileTypes = false;
  const response = panel.runModal;
  if (response === $.NSModalResponseCancel) return 'cancelled';
  if (response !== $.NSModalResponseOK) throw new Error('Unexpected save response');
  const url = panel.URL;
  if (!url || url.isNil() || !data.writeToURLAtomically(url, true)) throw new Error('PNG write failed');
  return 'saved';
}`;
const executableAvailable = (path: string) => {
  try { accessSync(path, constants.X_OK); return statSync(path).isFile(); }
  catch { return false; }
};
const execute: NativeExecutor = (executable, args, options) => new Promise((resolve, reject) => {
  let finish: (() => void) | undefined;
  let closed = !options.signal;
  const child = execFile(executable, args, options, (error, stdout, stderr) => {
    finish = () => {
      if (error) reject(new Error(String(stderr || error.message).slice(0, 2048)));
      else resolve(stdout);
    };
    if (closed) finish();
  });
  // An abort can invoke the execFile callback while the killed process is still
  // closing. Do not release the picker slot until the process has closed.
  if (options.signal) child.once('close', () => { closed = true; finish?.(); });
});
export class MacNativeImageActions implements NativeImageActions {
  constructor(private options: NativeOptions = {}) {}
  capabilities(): ImageCapabilities {
    if ((this.options.platform ?? process.platform) !== 'darwin') return { copyPng: false, revealInFinder: false };
    const available = this.options.executableAvailable ?? executableAvailable;
    const copyPng = available('/usr/bin/osascript');
    return { copyPng, revealInFinder: available('/usr/bin/open'), ...(copyPng ? { savePng: true } : {}) };
  }
  async copyPng(path: string): Promise<void> {
    if (!this.capabilities().copyPng) throw new NativeImageError(501, 'Copying PNG to the clipboard is unavailable on this system');
    await this.invoke('/usr/bin/osascript', ['-l', 'JavaScript', '-e', COPY_SCRIPT, path], 'Failed to copy PNG to the clipboard');
  }
  async revealInFinder(path: string): Promise<void> {
    if (!this.capabilities().revealInFinder) throw new NativeImageError(501, 'Revealing an image in Finder is unavailable on this system');
    await this.invoke('/usr/bin/open', ['-R', path], 'Failed to reveal the image in Finder');
  }
  async savePng(path: string, signal: AbortSignal): Promise<NativeSaveResult> {
    if (!this.capabilities().savePng) throw new NativeImageError(501, 'Saving PNG is unavailable on this system');
    try {
      signal.throwIfAborted();
      const stdout = await (this.options.execute ?? execute)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SAVE_SCRIPT, path], {
        shell: false, timeout: GALLERY_SAVE_TIMEOUT_MS, maxBuffer: 16 * 1024, killSignal: 'SIGKILL', signal,
      });
      if (stdout === 'saved' || stdout === 'saved\n') return 'saved';
      if (stdout === 'cancelled' || stdout === 'cancelled\n') return 'cancelled';
    } catch { /* Do not expose the OS error or paths. */ }
    throw new NativeImageError(502, 'Failed to save gallery PNG');
  }
  private async invoke(executable: string, args: string[], message: string) {
    try { await (this.options.execute ?? execute)(executable, args, { shell: false, timeout: 8000, maxBuffer: 16 * 1024, killSignal: 'SIGKILL' }); }
    catch (error) { throw new NativeImageError(502, `${message}: ${String(error instanceof Error ? error.message : error).slice(0, 2048)}`); }
  }
}
