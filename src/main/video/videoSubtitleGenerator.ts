import { app } from 'electron';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, parse } from 'node:path';
import type { AppConfig, VideoSubtitleOptions, VideoSubtitleProgress, VideoSubtitleResult } from '../../shared/types';
import type { ModelManager } from '../models/modelManager';
import type { WhisperRuntimeManager } from '../runtime/whisperRuntimeManager';
import { ProcessRunner } from '../jobs/processRunner';

interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

export class VideoSubtitleGenerator {
  private readonly jobsDir = join(app.getPath('userData'), 'video-subtitle-jobs');
  private readonly processes = new ProcessRunner();

  constructor(
    private readonly models: ModelManager,
    private readonly runtime: WhisperRuntimeManager
  ) {}

  async generate(
    videoPath: string,
    options: VideoSubtitleOptions,
    config: AppConfig,
    onProgress: (progress: VideoSubtitleProgress) => void,
    signal?: AbortSignal
  ): Promise<VideoSubtitleResult> {
    const extension = extname(videoPath).toLowerCase();
    if (!['.mp4', '.mov'].includes(extension)) {
      throw new Error('Choose an .mp4 or .mov video file.');
    }

    await stat(videoPath);
    const executable = cleanExecutablePath(config.local.whisperExecutablePath) || this.runtime.getExecutablePath();
    const runtimeStatus = await this.runtime.getStatus();
    if (!cleanExecutablePath(config.local.whisperExecutablePath) && !runtimeStatus.downloaded) {
      throw new Error(
        'Local Whisper needs whisper-cli.exe. Download the whisper.cpp runtime in Settings, or choose an existing whisper-cli.exe path.'
      );
    }

    const model = await this.models.getStatus(config.local.modelId);
    if (!model.downloaded) {
      throw new Error(`Download the ${config.local.modelId} local model before generating subtitles.`);
    }

    const outputDirectory = options.outputDirectory.trim() || dirname(videoPath);
    await mkdir(outputDirectory, { recursive: true });

    const chunkMinutes = clampNumber(options.chunkMinutes, 1, 120);
    const maxSubtitleChars = clampNumber(options.maxSubtitleChars, 16, 80);
    const workDir = join(this.jobsDir, `${Date.now()}-${safeBaseName(videoPath)}`);

    try {
      await mkdir(workDir, { recursive: true });
      onProgress({ stage: 'extracting', percent: 4, message: 'Extracting audio chunks with ffmpeg' });
      await this.extractAudioChunks(videoPath, workDir, chunkMinutes, config, signal);

      // FFmpeg cuts on packet boundaries, which can differ from the requested interval.
      const manifest = await readFile(join(workDir, 'chunks.csv'), 'utf8');
      const chunks = manifest
        .split(/\r?\n/)
        .filter(Boolean)
        .map((row) => {
          const [name, start] = row.split(',');
          if (!/^chunk-\d+\.wav$/.test(name) || !start || !Number.isFinite(Number(start))) {
            throw new Error('Invalid FFmpeg audio chunk timing.');
          }
          return { path: join(workDir, name), offsetMs: Math.round(Number(start) * 1000) };
        });

      if (!chunks.length) {
        throw new Error('ffmpeg did not produce any audio chunks. Check that the video has an audio track.');
      }

      const cues: SubtitleCue[] = [];
      for (const [index, { path: chunkPath, offsetMs }] of chunks.entries()) {
        const chunkNumber = index + 1;
        onProgress({
          stage: 'transcribing',
          currentChunk: chunkNumber,
          totalChunks: chunks.length,
          percent: Math.round(10 + (index / chunks.length) * 82),
          message: `Transcribing chunk ${chunkNumber} of ${chunks.length}`,
        });

        const outputBase = chunkPath.replace(/\.wav$/i, '');
        await this.transcribeChunk(chunkPath, outputBase, maxSubtitleChars, executable, model.path, config, signal);
        const chunkSrt = await readFile(`${outputBase}.srt`, 'utf-8');
        // Whisper's -ot seeks inside the input. Shift output cues instead.
        for (const cue of parseSrt(chunkSrt)) {
          cues.push({ ...cue, startMs: cue.startMs + offsetMs, endMs: cue.endMs + offsetMs });
        }
      }

      if (!cues.length) {
        throw new Error('Whisper completed, but no subtitle cues were produced.');
      }

      onProgress({ stage: 'writing', percent: 96, message: 'Writing subtitle files' });
      const outputBase = await nextAvailableOutputBase(outputDirectory, parse(videoPath).name);
      const srtPath = `${outputBase}.srt`;
      const txtPath = `${outputBase}.txt`;
      const normalized = normalizeCues(cues);
      await writeFile(srtPath, formatSrt(normalized, maxSubtitleChars), 'utf-8');
      await writeFile(txtPath, formatTimestampedText(normalized), 'utf-8');

      onProgress({ stage: 'complete', percent: 100, message: `Created ${basename(srtPath)}` });
      return { videoPath, srtPath, txtPath, chunks: chunks.length };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private async extractAudioChunks(
    videoPath: string,
    workDir: string,
    chunkMinutes: number,
    config: AppConfig,
    signal?: AbortSignal
  ): Promise<void> {
    const ffmpeg = cleanExecutablePath(config.videoSubtitles.ffmpegPath) || 'ffmpeg';
    await this.processes.run({
      command: ffmpeg,
      category: 'subtitle audio extraction',
      signal,
      timeoutMs: 30 * 60_000,
      args: [
        '-y',
        '-i',
        videoPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        'segment',
        '-segment_time',
        String(chunkMinutes * 60),
        '-segment_list',
        join(workDir, 'chunks.csv'),
        '-reset_timestamps',
        '1',
        join(workDir, 'chunk-%05d.wav'),
      ],
    });
  }

  private async transcribeChunk(
    chunkPath: string,
    outputBase: string,
    maxSubtitleChars: number,
    executable: string,
    modelPath: string,
    config: AppConfig,
    signal?: AbortSignal
  ): Promise<void> {
    const args = [
      '-m',
      modelPath,
      '-f',
      chunkPath,
      '-osrt',
      '-of',
      outputBase,
      '-t',
      String(config.local.threads || 4),
    ];

    if (!config.local.useGpu) args.push('-ng');
    if (config.local.flashAttention) args.push('-fa');
    if (config.output.mode === 'translateEnglish') args.push('-tr');
    if (maxSubtitleChars > 0) args.push('-ml', String(maxSubtitleChars), '-sow');

    // whisper-cli defaults to English when no language flag is supplied.
    args.push('-l', config.local.language.trim() || 'auto');

    await this.processes.run({
      command: executable,
      args,
      category: 'subtitle transcription',
      signal,
      timeoutMs: 60 * 60_000,
    });
  }
}

function parseSrt(input: string): SubtitleCue[] {
  return input
    .replace(/\r/g, '')
    .split(/\n{2,}/)
    .flatMap((block) => {
      const lines = block
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const timeLineIndex = lines.findIndex((line) => line.includes('-->'));
      if (timeLineIndex < 0) return [];
      const match = lines[timeLineIndex].match(/(\d{2}:\d{2}:\d{2}[,.]\d{3})\s+-->\s+(\d{2}:\d{2}:\d{2}[,.]\d{3})/);
      if (!match) return [];
      const text = lines
        .slice(timeLineIndex + 1)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) return [];
      return [{ startMs: parseTimestamp(match[1]), endMs: parseTimestamp(match[2]), text }];
    });
}

function normalizeCues(cues: SubtitleCue[]): SubtitleCue[] {
  return cues
    .filter((cue) => cue.text.trim() && cue.endMs > cue.startMs)
    .sort((a, b) => a.startMs - b.startMs)
    .map((cue, index, sorted) => {
      const next = sorted[index + 1];
      return {
        ...cue,
        endMs: next && cue.endMs > next.startMs ? Math.max(cue.startMs + 80, next.startMs - 1) : cue.endMs,
      };
    });
}

function formatSrt(cues: SubtitleCue[], maxLineLength: number): string {
  return `${cues
    .map((cue, index) =>
      [
        String(index + 1),
        `${formatSrtTimestamp(cue.startMs)} --> ${formatSrtTimestamp(cue.endMs)}`,
        wrapSubtitleText(cue.text, maxLineLength),
      ].join('\n')
    )
    .join('\n\n')}\n`;
}

function formatTimestampedText(cues: SubtitleCue[]): string {
  return `${cues.map((cue) => `[${formatTextTimestamp(cue.startMs)} --> ${formatTextTimestamp(cue.endMs)}] ${cue.text}`).join('\n')}\n`;
}

function wrapSubtitleText(text: string, maxLineLength: number): string {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && next.length > maxLineLength) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

function parseTimestamp(value: string): number {
  const [hms, millis] = value.replace(',', '.').split('.');
  const [hours, minutes, seconds] = hms.split(':').map(Number);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000 + Number(millis);
}

function formatSrtTimestamp(ms: number): string {
  return formatTimestamp(ms, ',');
}

function formatTextTimestamp(ms: number): string {
  return formatTimestamp(ms, '.');
}

function formatTimestamp(ms: number, decimal: ',' | '.'): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${decimal}${String(millis).padStart(3, '0')}`;
}

async function nextAvailableOutputBase(outputDirectory: string, sourceName: string): Promise<string> {
  for (let index = 0; index < 1000; index += 1) {
    const suffix = index === 0 ? '' : `-${index}`;
    const outputBase = join(outputDirectory, `${sourceName}_subtitles${suffix}`);
    if (!(await exists(`${outputBase}.srt`)) && !(await exists(`${outputBase}.txt`))) return outputBase;
  }
  throw new Error('Could not find an available subtitle output filename.');
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function safeBaseName(path: string): string {
  return (
    parse(path)
      .name.replace(/[^\w.-]+/g, '-')
      .slice(0, 60) || 'video'
  );
}

function cleanExecutablePath(path: string): string {
  return path.trim().replace(/^"|"$/g, '');
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
