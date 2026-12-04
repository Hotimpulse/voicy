import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AppConfig } from '../../shared/types';
import type { ModelManager } from '../models/modelManager';
import type { WhisperRuntimeManager } from '../runtime/whisperRuntimeManager';
import { ProcessRunner } from '../jobs/processRunner';

const AUDIO_EXTENSIONS = new Set(['.wav', '.flac', '.mp3', '.m4a', '.ogg']);

export class VoiceReferenceTranscriber {
  private readonly processes = new ProcessRunner();

  constructor(
    private readonly models: ModelManager,
    private readonly runtime: WhisperRuntimeManager
  ) {}

  async transcribe(audioPath: string, config: AppConfig): Promise<string> {
    if (!AUDIO_EXTENSIONS.has(extname(audioPath).toLowerCase()))
      throw new Error('Choose a WAV, FLAC, MP3, M4A, or OGG recording');
    const audio = await stat(audioPath).catch(() => {
      throw new Error('The selected voice recording could not be found');
    });
    if (!audio.isFile()) throw new Error('Choose an audio file for the voice recording');

    const runtimeStatus = await this.runtime.getStatus();
    const executable = config.local.whisperExecutablePath.trim() || this.runtime.getExecutablePath();
    if (!config.local.whisperExecutablePath.trim() && !runtimeStatus.downloaded)
      throw new Error('Download the whisper.cpp runtime in Settings to transcribe voice references');
    const model = await this.models.getStatus(config.local.modelId);
    if (!model.downloaded) throw new Error(`Download the ${config.local.modelId} Whisper model in Settings first`);

    const directory = await mkdtemp(join(tmpdir(), `voicy-voice-${randomUUID()}-`));
    const wavPath = join(directory, 'reference.wav');
    const outputBase = join(directory, 'reference');
    try {
      await this.processes.run({
        command: config.videoSubtitles.ffmpegPath.trim().replace(/^"|"$/g, '') || 'ffmpeg',
        args: ['-y', '-i', audioPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wavPath],
        category: 'voice reference audio conversion',
        timeoutMs: 2 * 60_000,
      });
      const args = [
        '-m',
        model.path,
        '-f',
        wavPath,
        '-otxt',
        '-of',
        outputBase,
        '-nt',
        '-t',
        String(config.local.threads || 4),
        '-l',
        config.local.language.trim() || 'auto',
      ];
      if (!config.local.useGpu) args.push('-ng');
      if (config.local.flashAttention) args.push('-fa');
      // A voice reference always needs the original words, even if dictation is configured to translate.
      await this.processes.run({
        command: executable,
        args,
        category: 'voice reference transcription',
        timeoutMs: 10 * 60_000,
      });
      const text = (await readFile(`${outputBase}.txt`, 'utf-8')).replace(/\s+/g, ' ').trim();
      if (!text) throw new Error('Whisper found no words in the recording. Enter the transcript by hand.');
      return text;
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
