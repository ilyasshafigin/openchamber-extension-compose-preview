import { spawn, type ChildProcess } from 'node:child_process';
import type { CommandResult } from '../shared/protocol';

export interface ProcessOutput extends CommandResult { stdout: string }
export class ProcessRunner {
  private children = new Set<ChildProcess>();
  constructor(private graceMs = 1500) {}
  run(executable: string, args: string[], phase: string, cwd: string, signal: AbortSignal): Promise<ProcessOutput> {
    return new Promise((resolve) => {
      const argv = [executable, ...args];
      if (signal.aborted) return resolve({ phase, argv, exitCode: null, signal: 'SIGTERM', stdout: '', stderr: 'Cancelled before launch' });
      const child = spawn(executable, args, { cwd, shell: false, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
      this.children.add(child);
      let stdout = '', stderr = '', overflow = false, stdoutBytes = 0;
      const limit = 16 * 1024 * 1024;
      child.stdout?.setEncoding('utf8');
      child.stderr?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdoutBytes += Buffer.byteLength(chunk);
        if (stdoutBytes > limit) { overflow = true; stop(); }
        else stdout += chunk;
      });
      child.stderr?.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-64 * 1024); });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const kill = (sig: NodeJS.Signals) => {
        if (!child.pid) return;
        try { if (process.platform !== 'win32') process.kill(-child.pid, sig); else child.kill(sig); } catch { /* The process has already exited. */ }
      };
      const stop = () => { kill('SIGTERM'); timer ??= setTimeout(() => kill('SIGKILL'), this.graceMs); };
      signal.addEventListener('abort', stop, { once: true });
      child.on('error', (error) => { stderr += error.message; });
      child.on('close', (exitCode, exitSignal) => {
        if (timer && !signal.aborted && !overflow) clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        this.children.delete(child);
        resolve({ phase, argv, exitCode: overflow ? -1 : exitCode, signal: exitSignal, stdout: overflow ? '' : stdout, stderr: overflow ? `${stderr}\nCLI output limit exceeded` : stderr });
      });
    });
  }
}
