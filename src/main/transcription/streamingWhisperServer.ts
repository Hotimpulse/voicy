import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';

export interface StreamingWhisperServerOptions {
  executablePath: string;
  modelPath: string;
  language: string;
  threads: number;
  useGpu: boolean;
  flashAttention: boolean;
  translate: boolean;
}

interface ServerInstance {
  child: ChildProcess;
  fingerprint: string;
  port: number;
  stderr: string;
}

const START_TIMEOUT_MS = 120_000;
const REQUEST_TIMEOUT_MS = 60_000;

export class StreamingWhisperServer {
  private instance?: ServerInstance;
  private startPromise?: Promise<void>;
  private startFingerprint?: string;
  private disposed = false;

  async prepare(options: StreamingWhisperServerOptions): Promise<void> {
    if (this.disposed) throw new Error('Live transcription server is shutting down');
    const fingerprint = getFingerprint(options);
    if (this.instance?.fingerprint === fingerprint && this.instance.child.exitCode === null) return;
    if (this.startPromise && this.startFingerprint === fingerprint) return this.startPromise;

    await this.stop();
    this.startFingerprint = fingerprint;
    const start = this.start(options, fingerprint).finally(() => {
      if (this.startPromise === start) {
        this.startPromise = undefined;
        this.startFingerprint = undefined;
      }
    });
    this.startPromise = start;
    return start;
  }

  async transcribe(wav: Uint8Array, options: StreamingWhisperServerOptions, signal?: AbortSignal): Promise<string> {
    await this.prepare(options);
    const instance = this.instance;
    if (!instance || instance.child.exitCode !== null) throw new Error('Live transcription server is not running');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const onAbort = (): void => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const form = new FormData();
      const bytes = new Uint8Array(wav.byteLength);
      bytes.set(wav);
      form.set('file', new Blob([bytes], { type: 'audio/wav' }), 'voicy-live.wav');
      form.set('response_format', 'verbose_json');
      form.set('no_language_probabilities', 'true');
      form.set('language', options.language.trim() || 'auto');
      form.set('translate', String(options.translate));
      form.set('no_timestamps', 'true');
      form.set('suppress_nst', 'true');
      form.set('best_of', '1');
      form.set('temperature', '0');
      form.set('temperature_inc', '0');

      const response = await fetch(`http://127.0.0.1:${instance.port}/inference`, {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });
      const body = await response.text();
      if (!response.ok)
        throw new Error(`Live transcription failed with HTTP ${response.status}: ${body.slice(0, 300)}`);
      const parsed = JSON.parse(body) as {
        text?: unknown;
        error?: unknown;
        segments?: Array<{ no_speech_prob?: unknown }>;
      };
      if (typeof parsed.error === 'string') throw new Error(parsed.error);
      if (parsed.segments?.length && parsed.segments.every((segment) => Number(segment.no_speech_prob) >= 0.65))
        return '';
      return typeof parsed.text === 'string' ? parsed.text : '';
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Live transcription request timed out or was cancelled');
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async stop(): Promise<void> {
    const instance = this.instance;
    this.instance = undefined;
    if (!instance || instance.child.exitCode !== null) return;
    const child = instance.child;
    child.kill();
    await Promise.race([new Promise<void>((resolve) => child.once('exit', () => resolve())), delay(1_500)]);
    if (child.exitCode === null && child.pid) killTree(child.pid);
  }

  dispose(): void {
    this.disposed = true;
    const instance = this.instance;
    this.instance = undefined;
    if (!instance || instance.child.exitCode !== null) return;
    instance.child.kill();
    if (instance.child.pid) killTree(instance.child.pid);
  }

  private async start(options: StreamingWhisperServerOptions, fingerprint: string): Promise<void> {
    const port = await reservePort();
    const args = [
      '-m',
      options.modelPath,
      '-t',
      String(Math.max(1, options.threads)),
      '-l',
      options.language.trim() || 'auto',
      '-nt',
      '-nf',
      '-sns',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
    ];
    if (!options.useGpu) args.push('-ng');
    if (options.flashAttention) args.push('-fa');
    else args.push('-nfa');
    if (options.translate) args.push('-tr');

    const child = spawn(options.executablePath, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const instance: ServerInstance = { child, fingerprint, port, stderr: '' };
    this.instance = instance;
    child.stderr?.on('data', (chunk: Buffer | string) => {
      instance.stderr = `${instance.stderr}${String(chunk)}`.slice(-8_000);
    });
    child.once('exit', () => {
      if (this.instance === instance) this.instance = undefined;
    });

    const spawnError = new Promise<never>((_, reject) => {
      child.once('error', (error) => reject(new Error(`Could not start whisper-server.exe: ${error.message}`)));
      child.once('exit', (code) => {
        if (code !== null && code !== 0) {
          reject(new Error(`whisper-server.exe exited with code ${code}. ${instance.stderr.trim()}`.trim()));
        }
      });
    });

    try {
      await Promise.race([waitForHealth(port, START_TIMEOUT_MS), spawnError]);
    } catch (error) {
      if (this.instance === instance) this.instance = undefined;
      child.kill();
      const detail = instance.stderr.trim();
      const message = error instanceof Error ? error.message : 'Could not prepare live transcription';
      throw new Error(detail ? `${message}\n${detail}` : message);
    }
  }
}

function getFingerprint(options: StreamingWhisperServerOptions): string {
  return JSON.stringify(options);
}

async function reservePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate a local port for live transcription'));
        return;
      }
      const port = address.port;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function waitForHealth(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'server did not answer';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return;
      lastError = `health returned HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await delay(150);
  }
  throw new Error(`Timed out while loading the live Whisper model: ${lastError}`);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function killTree(pid: number): void {
  if (process.platform === 'win32') {
    const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    killer.unref();
    return;
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    /* Process already exited. */
  }
}
