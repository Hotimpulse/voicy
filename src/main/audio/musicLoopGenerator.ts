import { mkdir, stat } from 'node:fs/promises';
import { basename, dirname, extname, join, parse } from 'node:path';
import type { AppConfig, MusicLoopOptions, MusicLoopProgress, MusicLoopResult } from '../../shared/types';
import { ProcessRunner } from '../jobs/processRunner';

const processes = new ProcessRunner();

interface ProbeResult {
  durationSeconds: number;
}

const AUDIO_EXTENSIONS = new Set(['.aac', '.aif', '.aiff', '.flac', '.m4a', '.mp3', '.ogg', '.opus', '.wav', '.wma']);

export class MusicLoopGenerator {
  async generate(
    audioPath: string,
    options: MusicLoopOptions,
    config: AppConfig,
    onProgress: (progress: MusicLoopProgress) => void
  ): Promise<MusicLoopResult> {
    const extension = extname(audioPath).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(extension)) {
      throw new Error('Choose a common audio file such as .mp3, .wav, .m4a, .flac, .aif, or .ogg.');
    }

    await stat(audioPath);

    const durationSeconds = clampNumber(options.durationSeconds, 0.1, 24 * 60 * 60);
    const outputDirectory = options.outputDirectory.trim() || dirname(audioPath);
    await mkdir(outputDirectory, { recursive: true });

    const ffmpeg = cleanExecutablePath(config.videoSubtitles.ffmpegPath) || 'ffmpeg';
    const ffprobe = resolveFfprobePath(ffmpeg);

    onProgress({ stage: 'probing', percent: 4, message: 'Checking source audio' });
    const source = await probeAudio(ffprobe, audioPath);
    if (source.durationSeconds <= 0) {
      throw new Error('Could not read the song duration.');
    }

    const crossfadeSeconds = calculateCrossfade(options.crossfadeSeconds, source.durationSeconds, durationSeconds);
    const copies = calculateCopies(durationSeconds, source.durationSeconds, crossfadeSeconds);
    const fadeInSeconds = clampNumber(options.fadeInSeconds, 0, durationSeconds / 2);
    const fadeOutSeconds = clampNumber(options.fadeOutSeconds, 0, durationSeconds / 2);
    const outputPath = await nextAvailableOutputPath(outputDirectory, parse(audioPath).name, durationSeconds);
    const filter = buildFilter({
      copies,
      sourceDurationSeconds: source.durationSeconds,
      durationSeconds,
      fadeInSeconds,
      fadeOutSeconds,
      crossfadeSeconds,
    });

    onProgress({
      stage: 'looping',
      percent: 12,
      message: copies > 1 ? `Blending ${copies} song copies` : 'Trimming source audio',
    });

    const args = buildFfmpegArgs(audioPath, outputPath, copies, crossfadeSeconds, filter);
    await runFfmpeg(ffmpeg, args, durationSeconds, (percent) => {
      onProgress({ stage: 'writing', percent, message: 'Writing extended WAV' });
    });

    onProgress({ stage: 'complete', percent: 100, message: `Created ${basename(outputPath)}` });
    return {
      audioPath,
      outputPath,
      durationSeconds,
      sourceDurationSeconds: source.durationSeconds,
      copies,
      crossfadeSeconds,
    };
  }
}

function buildFfmpegArgs(
  audioPath: string,
  outputPath: string,
  copies: number,
  crossfadeSeconds: number,
  filter: string
): string[] {
  const args = ['-y', '-hide_banner'];
  if (copies > 1 && !crossfadeSeconds) args.push('-stream_loop', '-1');
  args.push('-i', audioPath);
  if (crossfadeSeconds) args.push('-i', audioPath);

  args.push('-filter_complex', filter, '-map', '[out]', '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', outputPath);

  return args;
}

function buildFilter({
  copies,
  sourceDurationSeconds,
  durationSeconds,
  fadeInSeconds,
  fadeOutSeconds,
  crossfadeSeconds,
}: {
  copies: number;
  sourceDurationSeconds: number;
  durationSeconds: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
  crossfadeSeconds: number;
}): string {
  const normalize = 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=N/SR/TB';
  const parts = [`[0:a]${normalize}[a0]`];
  const fades: string[] = [];
  let current = 'a0';
  if (crossfadeSeconds > 0) {
    const overlap = Math.max(1, Math.round(crossfadeSeconds * 48000));
    const period = Math.round(sourceDurationSeconds * 48000) - overlap;
    parts.push(`[1:a]${normalize}[a1]`, `[a0][a1]acrossfade=ns=${overlap}:c1=tri:c2=tri[blend]`);
    current = 'blend';
    // Two copies contain the intro, one complete repeating period (including
    // the blend), and the original outro. Only repeat the middle period.
    if (copies > 2) fades.push(`aloop=loop=${copies - 2}:start=${period}:size=${period}`);
  }
  fades.push('asetpts=N/SR/TB', `atrim=0:${formatSeconds(durationSeconds)}`);
  if (fadeInSeconds > 0) fades.push(`afade=t=in:st=0:d=${formatSeconds(fadeInSeconds)}`);
  if (fadeOutSeconds > 0) {
    fades.push(
      `afade=t=out:st=${formatSeconds(Math.max(0, durationSeconds - fadeOutSeconds))}:d=${formatSeconds(fadeOutSeconds)}`
    );
  }
  fades.push('asetpts=PTS-STARTPTS[out]');
  parts.push(`[${current}]${fades.join(',')}`);

  return parts.join(';');
}

function calculateCopies(targetSeconds: number, sourceSeconds: number, crossfadeSeconds: number): number {
  if (targetSeconds <= sourceSeconds) return 1;
  const addedSeconds = Math.max(0.001, sourceSeconds - crossfadeSeconds);
  return Math.max(1, Math.ceil((targetSeconds - sourceSeconds) / addedSeconds) + 1);
}

function calculateCrossfade(requestedSeconds: number, sourceSeconds: number, targetSeconds: number): number {
  if (requestedSeconds <= 0 || targetSeconds <= sourceSeconds) return 0;
  const maxFade = Math.max(0, Math.min(sourceSeconds / 2, targetSeconds / 2) - 0.001);
  return clampNumber(requestedSeconds, 0, maxFade);
}

async function probeAudio(ffprobe: string, audioPath: string): Promise<ProbeResult> {
  const output = await runCapture(ffprobe, [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'json',
    audioPath,
  ]);
  const parsed = JSON.parse(output) as { format?: { duration?: string } };
  const durationSeconds = Number(parsed.format?.duration);
  if (!Number.isFinite(durationSeconds)) {
    throw new Error('ffprobe could not read the song duration.');
  }
  return { durationSeconds };
}

function runCapture(command: string, args: string[]): Promise<string> {
  return processes.run({ command, args, category: 'music probe', timeoutMs: 60_000 }).then((result) => result.stdout);
}

function runFfmpeg(
  command: string,
  args: string[],
  durationSeconds: number,
  onProgress: (percent: number) => void
): Promise<void> {
  return processes
    .run({
      command,
      args,
      category: 'music loop render',
      timeoutMs: 60 * 60_000,
      onStderr: (text) => {
        const seconds = parseFfmpegTime(text);
        if (seconds !== undefined) {
          onProgress(Math.min(98, Math.max(14, Math.round(14 + (seconds / durationSeconds) * 84))));
        }
      },
    })
    .then(() => undefined);
}

function parseFfmpegTime(text: string): number | undefined {
  const match = text.match(/time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
  if (!match) return undefined;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

async function nextAvailableOutputPath(
  outputDirectory: string,
  sourceName: string,
  durationSeconds: number
): Promise<string> {
  const safeName = sourceName.replace(/[^\w.-]+/g, '-').slice(0, 60) || 'music';
  const durationToken = formatDurationToken(durationSeconds);
  for (let index = 0; index < 1000; index += 1) {
    const suffix = index === 0 ? '' : `-${index}`;
    const outputPath = join(outputDirectory, `${safeName}_extended_${durationToken}${suffix}.wav`);
    if (!(await exists(outputPath))) return outputPath;
  }
  throw new Error('Could not find an available music output filename.');
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function resolveFfprobePath(ffmpeg: string): string {
  if (!ffmpeg.includes('\\') && !ffmpeg.includes('/')) return 'ffprobe';
  const parsed = parse(ffmpeg);
  const suffix = parsed.ext.toLowerCase() === '.exe' ? '.exe' : '';
  return join(parsed.dir, `ffprobe${suffix}`);
}

function cleanExecutablePath(path: string): string {
  return path.trim().replace(/^"|"$/g, '');
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function formatSeconds(value: number): string {
  return value.toFixed(6).replace(/0+$/g, '').replace(/\.$/g, '');
}

function formatDurationToken(durationSeconds: number): string {
  const totalSeconds = Math.floor(durationSeconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const millis = Math.round((durationSeconds - totalSeconds) * 1000);
  const main = hours > 0 ? `${pad(hours)}h${pad(minutes)}m${pad(seconds)}s` : `${pad(minutes)}m${pad(seconds)}s`;
  return millis > 0 ? `${main}${String(millis).padStart(3, '0')}ms` : main;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
