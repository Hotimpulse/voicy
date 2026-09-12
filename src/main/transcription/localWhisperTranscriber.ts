import { app } from 'electron';
import { mkdir, writeFile, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { AppConfig, TranscribeAudioPayload } from '../../shared/types';
import type { ModelManager } from '../models/modelManager';
import type { WhisperRuntimeManager } from '../runtime/whisperRuntimeManager';
import { ProcessRunner } from '../jobs/processRunner';

export class LocalWhisperTranscriber {
  private activeController?: AbortController;
  private readonly processes = new ProcessRunner();

  constructor(
    private readonly models: ModelManager,
    private readonly runtime: WhisperRuntimeManager
  ) {}

  async transcribe(payload: TranscribeAudioPayload, config: AppConfig): Promise<string> {
    const executable = config.local.whisperExecutablePath.trim() || this.runtime.getExecutablePath();
    const runtimeStatus = await this.runtime.getStatus();
    if (!config.local.whisperExecutablePath.trim() && !runtimeStatus.downloaded) {
      throw new Error(
        'Local Whisper needs whisper-cli.exe. Click Download whisper.cpp runtime in Settings, or choose an existing whisper-cli.exe path.'
      );
    }

    const model = await this.models.getStatus(config.local.modelId);
    if (!model.downloaded) {
      throw new Error(`Download the ${config.local.modelId} local model before offline transcription.`);
    }

    const tempDir = join(app.getPath('userData'), 'recordings');
    await mkdir(tempDir, { recursive: true });
    const inputPath = join(tempDir, `dictation-${Date.now()}.wav`);
    const outputBase = inputPath.replace(/\.wav$/i, '');
    const outputPath = `${outputBase}.txt`;

    await writeFile(inputPath, Buffer.from(payload.audio));

    const args = [
      '-m',
      model.path,
      '-f',
      inputPath,
      '-otxt',
      '-of',
      outputBase,
      '-nt',
      '-t',
      String(config.local.threads || 4),
    ];
    if (!config.local.useGpu) {
      args.push('-ng');
    }
    if (config.local.flashAttention) {
      args.push('-fa');
    }
    if (config.output.mode === 'translateEnglish') {
      args.push('-tr');
    }
    // whisper-cli defaults to English when no language flag is supplied, so
    // auto-detection must be requested explicitly rather than omitted.
    args.push('-l', config.local.language.trim() || 'auto');

    try {
      const controller = new AbortController();
      this.activeController = controller;
      await this.processes
        .run({
          command: executable,
          args,
          category: 'dictation transcription',
          signal: controller.signal,
          timeoutMs: 60 * 60_000,
        })
        .finally(() => {
          this.activeController = undefined;
        });
      return await readFile(outputPath, 'utf-8');
    } finally {
      await unlink(inputPath).catch(() => undefined);
      await unlink(outputPath).catch(() => undefined);
    }
  }

  cancel(): void {
    this.activeController?.abort();
  }
}
