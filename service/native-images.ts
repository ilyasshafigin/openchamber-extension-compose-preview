import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import type { ImageCapabilities } from '../shared/protocol';

export interface NativeImageActions {
  capabilities(): ImageCapabilities;
  copyPng(path: string): Promise<void>;
  revealInFinder(path: string): Promise<void>;
}
export class NativeImageError extends Error {
  constructor(public status: 501 | 502, message: string) { super(message); }
}
export interface NativeExecOptions {
  shell: false;
  timeout: number;
  maxBuffer: number;
  killSignal: 'SIGKILL';
}
export type NativeExecutor = (executable: string, args: string[], options: NativeExecOptions) => Promise<void>;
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
const executableAvailable = (path: string) => {
  try { accessSync(path, constants.X_OK); return statSync(path).isFile(); }
  catch { return false; }
};
const execute: NativeExecutor = (executable, args, options) => new Promise((resolve, reject) => {
  execFile(executable, args, options, (error, _stdout, stderr) => {
    if (error) reject(new Error(String(stderr || error.message).slice(0, 2048)));
    else resolve();
  });
});
export class MacNativeImageActions implements NativeImageActions {
  constructor(private options: NativeOptions = {}) {}
  capabilities(): ImageCapabilities {
    if ((this.options.platform ?? process.platform) !== 'darwin') return { copyPng: false, revealInFinder: false };
    const available = this.options.executableAvailable ?? executableAvailable;
    return { copyPng: available('/usr/bin/osascript'), revealInFinder: available('/usr/bin/open') };
  }
  async copyPng(path: string): Promise<void> {
    if (!this.capabilities().copyPng) throw new NativeImageError(501, 'Copying PNG to the clipboard is unavailable on this system');
    await this.invoke('/usr/bin/osascript', ['-l', 'JavaScript', '-e', COPY_SCRIPT, path], 'Failed to copy PNG to the clipboard');
  }
  async revealInFinder(path: string): Promise<void> {
    if (!this.capabilities().revealInFinder) throw new NativeImageError(501, 'Revealing an image in Finder is unavailable on this system');
    await this.invoke('/usr/bin/open', ['-R', path], 'Failed to reveal the image in Finder');
  }
  private async invoke(executable: string, args: string[], message: string) {
    try { await (this.options.execute ?? execute)(executable, args, { shell: false, timeout: 8000, maxBuffer: 16 * 1024, killSignal: 'SIGKILL' }); }
    catch (error) { throw new NativeImageError(502, `${message}: ${String(error instanceof Error ? error.message : error).slice(0, 2048)}`); }
  }
}
