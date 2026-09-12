import { app } from 'electron';
import { createWriteStream } from 'node:fs';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { get } from 'node:https';
import { join } from 'node:path';
import type { DownloadProgress, RuntimeStatus } from '../../shared/types';
import { ProcessRunner } from '../jobs/processRunner';

const processes = new ProcessRunner();

const WHISPER_RUNTIME_VERSION = 'v1.8.4';
const WHISPER_RUNTIME_ARCHIVE = 'whisper-bin-x64.zip';
const WHISPER_RUNTIME_URL = `https://github.com/ggml-org/whisper.cpp/releases/download/${WHISPER_RUNTIME_VERSION}/${WHISPER_RUNTIME_ARCHIVE}`;

export class WhisperRuntimeManager {
  private readonly runtimeDir = join(app.getPath('userData'), 'runtime', 'whisper.cpp');
  private readonly executablePath = join(this.runtimeDir, 'Release', 'whisper-cli.exe');
  private readonly serverExecutablePath = join(this.runtimeDir, 'Release', 'whisper-server.exe');
  private activeInstall?: Promise<RuntimeStatus>;

  async getStatus(): Promise<RuntimeStatus> {
    const [downloaded, streamingAvailable] = await Promise.all([
      exists(this.executablePath),
      exists(this.serverExecutablePath),
    ]);
    return {
      downloaded,
      folder: this.runtimeDir,
      executablePath: this.executablePath,
      serverExecutablePath: this.serverExecutablePath,
      streamingAvailable,
    };
  }

  getExecutablePath(): string {
    return this.executablePath;
  }

  getServerExecutablePath(): string {
    return this.serverExecutablePath;
  }

  async install(onProgress: (progress: DownloadProgress) => void, signal?: AbortSignal): Promise<RuntimeStatus> {
    if (this.activeInstall) return this.activeInstall;
    this.activeInstall = this.performInstall(onProgress, signal).finally(() => {
      this.activeInstall = undefined;
    });
    return this.activeInstall;
  }

  private async performInstall(
    onProgress: (progress: DownloadProgress) => void,
    signal?: AbortSignal
  ): Promise<RuntimeStatus> {
    const status = await this.getStatus();
    if (status.downloaded && status.streamingAvailable) {
      onProgress({
        modelId: 'whisper-runtime',
        receivedBytes: 0,
        state: 'complete',
        percent: 100,
        message: 'whisper-cli.exe already installed',
      });
      return status;
    }

    await mkdir(this.runtimeDir, { recursive: true });
    const archivePath = join(this.runtimeDir, WHISPER_RUNTIME_ARCHIVE);
    try {
      await this.downloadFile(WHISPER_RUNTIME_URL, archivePath, onProgress, 0, signal);
      onProgress({
        modelId: 'whisper-runtime',
        receivedBytes: 0,
        state: 'verifying',
        message: 'Extracting whisper.cpp runtime',
      });
      await expandArchive(archivePath, this.runtimeDir);
      const next = await this.getStatus();
      if (!next.downloaded)
        throw new Error(`Downloaded whisper.cpp runtime, but ${next.executablePath} was not found.`);
      onProgress({
        modelId: 'whisper-runtime',
        receivedBytes: 0,
        state: 'complete',
        percent: 100,
        message: 'whisper-cli.exe installed',
      });
      return next;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Whisper runtime installation failed';
      onProgress({ modelId: 'whisper-runtime', receivedBytes: 0, state: 'error', message });
      throw error;
    } finally {
      await unlink(archivePath).catch(() => undefined);
    }
  }

  private async downloadFile(
    url: string,
    destination: string,
    onProgress: (progress: DownloadProgress) => void,
    redirects = 0,
    signal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Whisper runtime download cancelled'));
        return;
      }
      const request = get(url, (response) => {
        if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location) {
          response.resume();
          if (redirects > 5) {
            reject(new Error('Too many whisper.cpp runtime download redirects'));
            return;
          }
          this.downloadFile(response.headers.location, destination, onProgress, redirects + 1, signal)
            .then(resolve)
            .catch(reject);
          return;
        }

        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`whisper.cpp runtime download failed with HTTP ${response.statusCode}`));
          return;
        }

        const totalBytes = Number(response.headers['content-length'] ?? 0) || undefined;
        let receivedBytes = 0;
        const file = createWriteStream(destination);

        response.on('data', (chunk: Buffer) => {
          receivedBytes += chunk.length;
          onProgress({
            modelId: 'whisper-runtime',
            receivedBytes,
            totalBytes,
            percent: totalBytes ? Math.round((receivedBytes / totalBytes) * 100) : undefined,
            state: 'downloading',
          });
        });

        file.on('finish', () => file.close(() => resolve()));
        file.on('error', reject);
        response.pipe(file);
      });

      const onAbort = (): void => {
        request.destroy(new Error('Whisper runtime download cancelled'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      request.once('close', () => signal?.removeEventListener('abort', onAbort));
      request.setTimeout(30_000, () => request.destroy(new Error('Whisper runtime download stalled')));
      request.on('error', reject);
    });
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function expandArchive(archivePath: string, destination: string): Promise<void> {
  const script = `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${destination.replace(/'/g, "''")}' -Force`;
  return processes
    .run({
      command: 'powershell.exe',
      args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      category: 'Whisper runtime extraction',
      timeoutMs: 10 * 60_000,
    })
    .then(() => undefined);
}
