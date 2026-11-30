import { describe, expect, test } from 'bun:test';
import { MacNativeImageActions, type NativeExecOptions } from '../service/native-images';

describe('Native PNG actions without system side effects', () => {
  test('macOS uses fixed programs and separate safe arguments', async () => {
    const calls: { executable: string; args: string[]; options: NativeExecOptions }[] = [];
    const actions = new MacNativeImageActions({ platform: 'darwin', executableAvailable: () => true, execute: async (executable, args, options) => { calls.push({ executable, args, options }); } });
    expect(actions.capabilities()).toEqual({ copyPng: true, revealInFinder: true });
    expect(calls).toHaveLength(0);
    const path = '/project with spaces/image-é "quote" \'single\' $(no shell).png';
    await actions.copyPng(path);
    await actions.revealInFinder(path);
    expect(calls[0].executable).toBe('/usr/bin/osascript');
    expect(calls[0].args.slice(0, 3)).toEqual(['-l', 'JavaScript', '-e']);
    expect(calls[0].args).toHaveLength(5);
    expect(calls[0].args[4]).toBe(path);
    const script = calls[0].args[3];
    expect(script).toContain('$.NSData.dataWithContentsOfFile(argv[0])');
    expect(script).toContain('$.NSPasteboard.generalPasteboard');
    expect(script).toContain('pasteboard.clearContents;');
    expect(script).toContain('pasteboard.setDataForType(data, $.NSPasteboardTypePNG)');
    expect(script).toContain('data.isNil()');
    expect(script).not.toContain(path);
    expect(calls[1].executable).toBe('/usr/bin/open');
    expect(calls[1].args).toEqual(['-R', path]);
    for (const call of calls) expect(call.options).toEqual({ shell: false, timeout: 8000, maxBuffer: 16 * 1024, killSignal: 'SIGKILL' });
    await actions.copyPng('/another.png');
    expect(calls[2].args[3]).toBe(script);
  });
  test('other systems and missing programs do not execute commands', async () => {
    let execCount = 0, probes = 0;
    for (const platform of ['linux', 'win32']) {
      const actions = new MacNativeImageActions({ platform, executableAvailable: () => { probes++; return true; }, execute: async () => { execCount++; } });
      expect(actions.capabilities()).toEqual({ copyPng: false, revealInFinder: false });
      await expect(actions.copyPng('/x.png')).rejects.toMatchObject({ status: 501 });
      await expect(actions.revealInFinder('/x.png')).rejects.toMatchObject({ status: 501 });
    }
    expect(probes).toBe(0);
    const missing = new MacNativeImageActions({ platform: 'darwin', executableAvailable: () => false, execute: async () => { execCount++; } });
    expect(missing.capabilities()).toEqual({ copyPng: false, revealInFinder: false });
    await expect(missing.copyPng('/x.png')).rejects.toMatchObject({ status: 501 });
    await expect(missing.revealInFinder('/x.png')).rejects.toMatchObject({ status: 501 });
    expect(execCount).toBe(0);
  });
  test('availability of each program is checked independently without execution', () => {
    const actions = new MacNativeImageActions({ platform: 'darwin', executableAvailable: (path) => path === '/usr/bin/open', execute: async () => { throw new Error('must not execute'); } });
    expect(actions.capabilities()).toEqual({ copyPng: false, revealInFinder: true });
  });
  test('an error or timeout is not replaced by successful path copying', async () => {
    const actions = new MacNativeImageActions({ platform: 'darwin', executableAvailable: () => true, execute: async () => { throw new Error('synthetic native timeout ' + 'x'.repeat(10_000)); } });
    try { await actions.copyPng('/x.png'); throw new Error('must reject'); }
    catch (error) {
      expect(error).toMatchObject({ status: 502 });
      expect((error as Error).message).toContain('Failed to copy PNG');
      expect((error as Error).message).toContain('synthetic native timeout');
      expect((error as Error).message.length).toBeLessThan(2200);
    }
    await expect(actions.revealInFinder('/x.png')).rejects.toMatchObject({ status: 502 });
  });
});
