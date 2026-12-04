import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';

export interface ProcessRunOptions {
  command: string;
  args?: string[];
  category: string;
  jobId?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  killGraceMs?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  cleanupPaths?: string[];
  maxCaptureBytes?: number;
  onStdout?: (chunk: string) => void;
  onStderr?: (chunk: string) => void;
}

export interface ProcessResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly category: string,
    readonly jobId: string | undefined,
    readonly exitCode: number | undefined,
    readonly diagnostic: string
  ) {
    super(message);
    this.name = 'ProcessError';
  }
}

export class ProcessRunner {
  async run(options: ProcessRunOptions): Promise<ProcessResult> {
    const limit = options.maxCaptureBytes ?? 64 * 1024;
    let stdout = '';
    let stderr = '';
    let timeout: NodeJS.Timeout | undefined;
    let hardKill: NodeJS.Timeout | undefined;
    let aborted = false;

    try {
      return await new Promise<ProcessResult>((resolve, reject) => {
        const child = spawn(options.command, options.args ?? [], {
          windowsHide: true,
          cwd: options.cwd,
          env: options.env,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        const append = (current: string, chunk: Buffer | string): string => `${current}${String(chunk)}`.slice(-limit);
        child.stdout.on('data', (chunk) => {
          stdout = append(stdout, chunk);
          options.onStdout?.(String(chunk));
        });
        child.stderr.on('data', (chunk) => {
          stderr = append(stderr, chunk);
          options.onStderr?.(String(chunk));
        });

        const terminate = (): void => {
          if (aborted) return;
          aborted = true;
          if (process.platform === 'win32') {
            killTree(child.pid, () => child.kill());
            hardKill = setTimeout(() => child.kill(), options.killGraceMs ?? 1500);
          } else {
            child.kill();
            hardKill = setTimeout(() => killTree(child.pid), options.killGraceMs ?? 1500);
          }
        };
        const onAbort = (): void => terminate();
        options.signal?.addEventListener('abort', onAbort, { once: true });
        if (options.signal?.aborted) terminate();
        if (options.timeoutMs) timeout = setTimeout(terminate, options.timeoutMs);

        const finish = (): void => {
          if (timeout) clearTimeout(timeout);
          if (hardKill) clearTimeout(hardKill);
          options.signal?.removeEventListener('abort', onAbort);
        };
        child.once('error', (error) => {
          finish();
          reject(new ProcessError(error.message, options.category, options.jobId, undefined, stderr.trim()));
        });
        // close follows the final stdout/stderr bytes; exit can truncate JSON reports.
        child.once('close', (code) => {
          finish();
          if (aborted) {
            const reason = options.signal?.aborted ? 'cancelled' : 'timed out';
            reject(
              new ProcessError(
                `${options.category} ${reason}`,
                options.category,
                options.jobId,
                code ?? undefined,
                stderr.trim()
              )
            );
          } else if (code === 0) resolve({ stdout, stderr, exitCode: 0 });
          else
            reject(
              new ProcessError(
                `${options.category} failed with code ${code ?? 'unknown'}`,
                options.category,
                options.jobId,
                code ?? undefined,
                stderr.trim()
              )
            );
        });
      });
    } finally {
      await Promise.all(
        (options.cleanupPaths ?? []).map((path) => rm(path, { recursive: true, force: true }).catch(() => undefined))
      );
    }
  }
}

function killTree(pid: number | undefined, fallback?: () => void): void {
  if (!pid) return;
  if (process.platform === 'win32') {
    const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.once('error', () => fallback?.());
    killer.once('exit', (code) => {
      if (code !== 0) fallback?.();
    });
    killer.unref();
  } else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* Process already exited. */
    }
  }
}
