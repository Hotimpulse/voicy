import { app } from 'electron';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import { get } from 'node:https';
import { join } from 'node:path';
import type { DownloadProgress, ModelStatus } from '../../shared/types';
import { getWhisperModel } from '../../shared/whisperModels';
import { selectedModelVersion } from './modelRepositorySelection';

export class ModelManager {
  private readonly modelsDir = join(app.getPath('userData'), 'models');
  private readonly verified = new Map<string, string>();
  private readonly downloads = new Map<string, Promise<ModelStatus>>();

  getModelsDir(): string {
    return this.modelsDir;
  }

  async getStatus(modelId: string): Promise<ModelStatus> {
    const model = getWhisperModel(modelId);
    const fileName = `ggml-${model.id}.bin`;
    const selected = selectedModelVersion(`whisper-${model.id}`);
    const path = join(selected?.path ?? this.modelsDir, fileName);
    const expectedSha1 = selected?.files?.find((file) => file.name === fileName)?.sha1 ?? model.sha1;
    try {
      const file = await stat(path);
      const signature = `${file.size}:${file.mtimeMs}`;
      let valid = this.verified.get(path) === signature;
      if (!valid) {
        valid = (await hashFile(path)) === expectedSha1;
        if (valid) this.verified.set(path, signature);
      }
      return {
        id: model.id,
        fileName,
        path,
        downloaded: valid,
        sizeBytes: file.size,
        sha1: expectedSha1,
        integrity: valid ? 'ready' : 'corrupt',
      };
    } catch {
      return { id: model.id, fileName, path, downloaded: false, sha1: model.sha1, integrity: 'missing' };
    }
  }

  async download(
    modelId: string,
    onProgress: (progress: DownloadProgress) => void,
    signal?: AbortSignal
  ): Promise<ModelStatus> {
    const model = getWhisperModel(modelId);
    const active = this.downloads.get(model.id);
    if (active) return active;
    const download = this.performDownload(model.id, onProgress, signal).finally(() => this.downloads.delete(model.id));
    this.downloads.set(model.id, download);
    return download;
  }

  private async performDownload(
    modelId: string,
    onProgress: (progress: DownloadProgress) => void,
    signal?: AbortSignal
  ): Promise<ModelStatus> {
    const model = getWhisperModel(modelId);
    await mkdir(this.modelsDir, { recursive: true });

    const destination = join(this.modelsDir, `ggml-${model.id}.bin`);
    const existing = await this.getStatus(model.id);
    if (existing.downloaded) {
      onProgress({
        modelId: model.id,
        receivedBytes: existing.sizeBytes ?? 0,
        state: 'complete',
        percent: 100,
        message: 'Model already downloaded',
      });
      return existing;
    }

    const temp = `${destination}.download`;
    const url = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${model.id}.bin?download=true`;

    await this.downloadFile(url, temp, model.id, onProgress, 0, signal).catch(async (error: unknown) => {
      await unlink(temp).catch(() => undefined);
      const message = error instanceof Error ? error.message : 'Model download failed';
      onProgress({ modelId: model.id, receivedBytes: 0, state: 'error', message });
      throw error;
    });
    onProgress({ modelId: model.id, receivedBytes: 0, state: 'verifying', message: 'Verifying checksum' });

    const sha1 = await hashFile(temp);
    if (sha1 !== model.sha1) {
      await unlink(temp).catch(() => undefined);
      const message = `Checksum mismatch for ${model.id}. Expected ${model.sha1}, got ${sha1}.`;
      onProgress({ modelId: model.id, receivedBytes: 0, state: 'error', message });
      throw new Error(message);
    }

    await rename(temp, destination);
    const status = await this.getStatus(model.id);
    onProgress({ modelId: model.id, receivedBytes: status.sizeBytes ?? 0, state: 'complete', percent: 100 });
    return status;
  }

  private async downloadFile(
    url: string,
    destination: string,
    modelId: string,
    onProgress: (progress: DownloadProgress) => void,
    redirects = 0,
    signal?: AbortSignal
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Model download cancelled'));
        return;
      }
      const request = get(url, (response) => {
        if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location) {
          response.resume();
          if (redirects > 5) {
            reject(new Error('Too many model download redirects'));
            return;
          }
          this.downloadFile(response.headers.location, destination, modelId, onProgress, redirects + 1, signal)
            .then(resolve)
            .catch(reject);
          return;
        }

        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`Model download failed with HTTP ${response.statusCode}`));
          return;
        }

        const totalBytes = Number(response.headers['content-length'] ?? 0) || undefined;
        let receivedBytes = 0;
        const file = createWriteStream(destination);

        response.on('data', (chunk: Buffer) => {
          receivedBytes += chunk.length;
          onProgress({
            modelId,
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
        request.destroy(new Error('Model download cancelled'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      request.once('close', () => signal?.removeEventListener('abort', onAbort));
      request.setTimeout(30_000, () => request.destroy(new Error('Model download stalled')));
      request.on('error', reject);
    });
  }
}

async function hashFile(path: string): Promise<string> {
  const { createReadStream } = await import('node:fs');
  return new Promise((resolve, reject) => {
    const hash = createHash('sha1');
    const stream = createReadStream(path);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}
