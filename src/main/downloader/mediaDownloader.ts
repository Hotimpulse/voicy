import { randomUUID } from 'node:crypto';
import { access, copyFile, link, mkdir, mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, extname, isAbsolute, join, parse, relative } from 'node:path';
import { buildMediaDownloadPlan, normalizeMediaInfo, validateMediaUrl } from '../../shared/mediaDownload';
import type {
  AppConfig,
  MediaDownloadBatchResult,
  MediaDownloadHistoryEntry,
  MediaDownloadInfo,
  MediaDownloadRequest,
  MediaDownloaderStatus,
} from '../../shared/types';
import { ProcessError, ProcessRunner } from '../jobs/processRunner';
import { DownloadHistory } from './downloadHistory';
import { DownloaderRuntime, type DownloadContext } from './downloaderRuntime';

type Settings = Pick<AppConfig, 'downloader' | 'videoSubtitles'>;

export class MediaDownloader {
  private readonly runtime: DownloaderRuntime;
  private readonly history: DownloadHistory;
  private readonly previews = new Map<string, string>();
  private downloading = false;

  constructor(
    private readonly directory: string,
    private readonly defaultOutput: string,
    private readonly processes = new ProcessRunner()
  ) {
    this.runtime = new DownloaderRuntime(join(directory, 'runtime'), processes);
    this.history = new DownloadHistory(join(directory, 'history.json'));
  }

  async initialize(): Promise<void> {
    await this.history.load();
    const previews = join(this.directory, 'previews');
    const entries = await readdir(previews, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith('preview-')) continue;
      const path = join(previews, entry.name);
      if (Date.now() - (await stat(path)).mtimeMs > 24 * 60 * 60_000) await rm(path, { recursive: true, force: true });
    }
  }
  listHistory(): MediaDownloadHistoryEntry[] {
    return this.history.list();
  }
  outputDirectory(settings: Settings): string {
    return settings.downloader.outputDirectory.trim() || this.defaultOutput;
  }

  async getStatus(settings: Settings): Promise<MediaDownloaderStatus> {
    const engine = await this.runtime.engine(settings.downloader.ytDlpPath);
    const [version, ffmpeg, javascript] = await Promise.allSettled([
      this.processes.run({ command: engine, args: ['--version'], category: 'yt-dlp', timeoutMs: 10000 }),
      this.processes.run({
        command: settings.videoSubtitles.ffmpegPath || 'ffmpeg',
        args: ['-version'],
        category: 'FFmpeg',
        timeoutMs: 5000,
      }),
      this.runtime.javascriptArgs(),
    ]);
    return {
      enginePath: engine,
      engineVersion: version.status === 'fulfilled' ? version.value.stdout.trim() : undefined,
      ffmpegAvailable: ffmpeg.status === 'fulfilled',
      javascriptRuntime: javascript.status === 'fulfilled' ? javascript.value[1] : undefined,
      outputDirectory: this.outputDirectory(settings),
    };
  }

  async install(context: DownloadContext): Promise<void> {
    if (this.downloading) throw new Error('Wait for the active download before updating the engine');
    await this.runtime.install(context);
  }

  async inspect(url: string, settings: Settings, context: DownloadContext): Promise<MediaDownloadInfo> {
    const validated = validateMediaUrl(url);
    context.update('Checking available formats');
    let raw: Record<string, unknown>;
    try {
      raw = await this.extract(validated, ['--no-playlist'], settings, context);
    } catch (error) {
      if (context.signal.aborted || !/requested format.*not available/i.test(errorMessage(error))) throw error;
      raw = await this.extract(validated, ['--no-playlist', '--format', 'best'], settings, context);
    }
    return normalizeMediaInfo(raw, validated);
  }

  async preview(url: string, settings: Settings, context: DownloadContext): Promise<string> {
    const validated = validateMediaUrl(url);
    await this.requireFfmpeg(settings);
    await mkdir(join(this.directory, 'previews'), { recursive: true });
    const staging = await mkdtemp(join(this.directory, 'previews', 'preview-'));
    try {
      context.update('Downloading a small video preview');
      const source = await this.downloadSource(
        validated,
        'b[height<=360][ext=mp4]/bv[height<=360]+ba/b[height<=480]/b/bv+ba',
        staging,
        settings,
        context
      );
      const output = join(staging, 'preview.mp4');
      context.update('Preparing video preview');
      await this.ffmpeg(
        settings,
        [
          '-i',
          source.path,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-vf',
          'scale=-2:360',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '28',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '96k',
          '-movflags',
          '+faststart',
          output,
        ],
        context
      );
      await rm(source.path, { force: true });
      context.signal.throwIfAborted();
      this.previews.set(output, staging);
      return output;
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
  }

  async releasePreview(path: string): Promise<void> {
    const directory = this.previews.get(path);
    if (!directory) return;
    this.previews.delete(path);
    await rm(directory, { recursive: true, force: true });
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.previews.keys()].map((path) => this.releasePreview(path)));
  }

  async download(
    request: MediaDownloadRequest,
    settings: Settings,
    context: DownloadContext
  ): Promise<MediaDownloadHistoryEntry> {
    if (this.downloading) throw new Error('A download is already running');
    this.downloading = true;
    try {
      const url = validateMediaUrl(request.url);
      const plan = buildMediaDownloadPlan(request);
      if (request.clip || plan.mode !== 'video-audio' || plan.selector.includes('+'))
        await this.requireFfmpeg(settings);
      return await this.downloadOne({ ...request, url }, plan.selector, plan.mode, settings, context);
    } finally {
      this.downloading = false;
    }
  }

  async batch(
    url: string,
    count: number,
    settings: Settings,
    context: DownloadContext
  ): Promise<MediaDownloadBatchResult> {
    const validated = validateMediaUrl(url);
    if (!Number.isInteger(count) || count < 1 || count > 1000)
      throw new Error('Choose between 1 and 1000 recent videos');
    if (this.downloading) throw new Error('A download is already running');
    this.downloading = true;
    try {
      await this.requireFfmpeg(settings);
      context.update('Reading channel or playlist');
      const raw = await this.extract(
        validated,
        ['--yes-playlist', '--flat-playlist', '--playlist-end', String(count)],
        settings,
        context
      );
      const entries = (Array.isArray(raw.entries) ? raw.entries : [raw]).slice(0, count) as Record<string, unknown>[];
      const result: MediaDownloadBatchResult = { completed: [], failed: [] };
      const height = settings.downloader.preferredVideoHeight;
      const bitrate = settings.downloader.preferredAudioBitrate;
      const video = `bv${height ? `[height<=${height}]` : ''}`;
      const audio = `ba${bitrate ? `[abr<=${bitrate}]` : ''}`;
      const selector = `${video}+${audio}/${video}+ba/b${height ? `[height<=${height}]` : ''}/bv+ba/b`;
      for (let index = 0; index < entries.length; index++) {
        context.signal.throwIfAborted();
        const entry = entries[index];
        const title = String(entry?.title ?? `Video ${index + 1}`);
        const itemContext: DownloadContext = {
          signal: context.signal,
          update: (message, percent) =>
            context.update(
              `${index + 1}/${entries.length} · ${message}`,
              ((index + (percent ?? 0) / 100) / entries.length) * 100
            ),
        };
        try {
          const itemUrl = validateMediaUrl(entry?.webpage_url ?? entry?.url);
          result.completed.push(
            await this.downloadOne({ url: itemUrl }, selector, 'video-audio', settings, itemContext)
          );
        } catch (error) {
          if (context.signal.aborted) throw error;
          result.failed.push({ title, message: errorMessage(error) });
        }
      }
      if (!entries.length) throw new Error('No videos found in this channel or playlist');
      if (!result.completed.length) throw new Error(result.failed[0]?.message ?? 'No videos could be downloaded');
      context.update(
        `${result.completed.length} downloaded${result.failed.length ? ` · ${result.failed.length} failed` : ''}`,
        100
      );
      return result;
    } finally {
      this.downloading = false;
    }
  }

  private async downloadOne(
    request: MediaDownloadRequest,
    selector: string,
    mode: MediaDownloadHistoryEntry['mode'],
    settings: Settings,
    context: DownloadContext
  ): Promise<MediaDownloadHistoryEntry> {
    const directory = this.outputDirectory(settings);
    await mkdir(directory, { recursive: true });
    const staging = await mkdtemp(join(directory, '.voicy-download-'));
    try {
      const source = await this.downloadSource(request.url, selector, staging, settings, context);
      if (request.clip && source.duration && request.clip.endSeconds > source.duration + 0.1)
        throw new Error('The clip range extends past the end of this video');
      let processed = source.path;
      const selectAudio =
        mode === 'video-audio' &&
        request.videoFormatId &&
        request.audioFormatId &&
        request.videoFormatId !== request.audioFormatId;
      if (request.clip || mode !== 'video-audio' || selectAudio) {
        context.update(
          mode === 'audio-only' ? 'Converting to MP3' : request.clip ? 'Extracting selected range' : 'Removing audio',
          95
        );
        const suffix = mode === 'audio-only' ? '.mp3' : request.clip ? '.mp4' : extname(source.path);
        processed = join(staging, `processed${suffix}`);
        const args = ['-i', source.path];
        if (request.clip)
          args.push(
            '-ss',
            String(request.clip.startSeconds),
            '-t',
            String(request.clip.endSeconds - request.clip.startSeconds)
          );
        if (mode === 'audio-only')
          args.push(
            '-map',
            '0:a:0',
            '-vn',
            '-c:a',
            'libmp3lame',
            ...(settings.downloader.preferredAudioBitrate
              ? ['-b:a', `${settings.downloader.preferredAudioBitrate}k`]
              : ['-q:a', '0'])
          );
        else {
          args.push('-map', '0:v:0');
          if (mode === 'video-audio') args.push('-map', `0:a:${Math.max(0, source.audioStreams - 1)}?`);
          if (request.clip)
            args.push(
              '-c:v',
              'libx264',
              '-preset',
              'fast',
              '-crf',
              '18',
              '-pix_fmt',
              'yuv420p',
              '-c:a',
              'aac',
              '-movflags',
              '+faststart'
            );
          else args.push('-c', 'copy');
        }
        args.push(processed);
        await this.ffmpeg(settings, args, context);
      }
      context.signal.throwIfAborted();
      const stem = parse(source.path).name;
      const modeSuffix = mode === 'audio-only' ? ' [audio]' : mode === 'video-only' ? ' [silent]' : '';
      const clipSuffix = request.clip ? ` [${request.clip.startSeconds}-${request.clip.endSeconds}s]` : '';
      const path = await publishFile(processed, directory, `${stem}${modeSuffix}${clipSuffix}`, extname(processed));
      const entry: MediaDownloadHistoryEntry = {
        id: randomUUID(),
        title: source.title || stem,
        url: request.url,
        filePath: path,
        mode,
        createdAt: new Date().toISOString(),
        sizeBytes: (await stat(path)).size,
        clip: request.clip,
      };
      await this.history.add(entry);
      context.update('Download complete', 100);
      return entry;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  private async extract(
    url: string,
    extra: string[],
    settings: Settings,
    context: DownloadContext
  ): Promise<Record<string, unknown>> {
    const result = await this.runYtDlp(
      ['--dump-single-json', '--skip-download', ...extra, '--', url],
      settings,
      context,
      3 * 60_000
    );
    try {
      return JSON.parse(result.stdout) as Record<string, unknown>;
    } catch {
      throw new Error('yt-dlp returned incomplete media information. Update the downloader engine and retry.');
    }
  }

  private async downloadSource(
    url: string,
    selector: string,
    directory: string,
    settings: Settings,
    context: DownloadContext
  ): Promise<{ path: string; title: string; duration: number; audioStreams: number }> {
    const report = join(directory, 'completed.json');
    let pending = '';
    const onStdout = (chunk: string): void => {
      pending += chunk;
      const lines = pending.split(/\r?\n/);
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('VOICY_PROGRESS:')) continue;
        try {
          const progress = JSON.parse(line.slice('VOICY_PROGRESS:'.length)) as {
            downloaded_bytes?: number;
            total_bytes?: number;
            total_bytes_estimate?: number;
            speed?: number;
            eta?: number;
            status?: string;
          };
          const total = progress.total_bytes || progress.total_bytes_estimate;
          const percent = total ? Math.min(92, ((progress.downloaded_bytes ?? 0) / total) * 92) : undefined;
          const speed = progress.speed ? ` · ${(progress.speed / 1024 / 1024).toFixed(1)} MB/s` : '';
          const eta = progress.eta ? ` · ${Math.ceil(progress.eta)}s left` : '';
          context.update(
            progress.status === 'finished' ? 'Merging and saving media' : `Downloading${speed}${eta}`,
            percent
          );
        } catch {
          /* Ignore a malformed progress line, not the process result. */
        }
      }
    };
    const args = [
      '--no-playlist',
      '--no-simulate',
      '--newline',
      '--progress',
      '--progress-delta',
      '0.3',
      '--progress-template',
      'download:VOICY_PROGRESS:%(progress)j',
      '--print-to-file',
      'after_move:%()j',
      report,
      '--windows-filenames',
      '--trim-filenames',
      '160',
      '--no-continue',
      '--force-overwrites',
      '--merge-output-format',
      'mp4',
      '--audio-multistreams',
      '--format',
      selector,
      '--output',
      join(directory, '%(title)s [%(id)s].%(ext)s'),
      '--',
      url,
    ];
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await this.runYtDlp(args, settings, context, 24 * 60 * 60_000, onStdout);
        break;
      } catch (error) {
        if (attempt || context.signal.aborted || !/403|Forbidden/i.test(errorMessage(error))) throw error;
        context.update('Refreshing expired media URLs and retrying');
        await rm(report, { force: true });
        pending = '';
      }
    }
    const raw = JSON.parse((await readFile(report, 'utf8')).trim().split('\n').at(-1)!) as {
      filepath?: string;
      title?: string;
      duration?: number;
      requested_formats?: { acodec?: string }[];
    };
    if (!raw.filepath || !isInside(directory, raw.filepath))
      throw new Error('yt-dlp did not report a valid completed file');
    await access(raw.filepath);
    if ((await stat(raw.filepath)).size === 0) throw new Error('The downloaded file is empty');
    return {
      path: raw.filepath,
      title: raw.title ?? '',
      duration: raw.duration ?? 0,
      audioStreams: raw.requested_formats?.filter((format) => format.acodec && format.acodec !== 'none').length || 1,
    };
  }

  private async runYtDlp(
    args: string[],
    settings: Settings,
    context: DownloadContext,
    timeoutMs: number,
    onStdout?: (chunk: string) => void
  ) {
    const command = await this.runtime.engine(settings.downloader.ytDlpPath);
    try {
      return await this.processes.run({
        command,
        args: [
          '--ignore-config',
          '--no-colors',
          '--encoding',
          'utf-8',
          '--socket-timeout',
          '30',
          '--retries',
          '3',
          ...(await this.runtime.javascriptArgs()),
          ...(settings.videoSubtitles.ffmpegPath && settings.videoSubtitles.ffmpegPath !== 'ffmpeg'
            ? ['--ffmpeg-location', settings.videoSubtitles.ffmpegPath]
            : []),
          ...args,
        ],
        category: 'Media download',
        timeoutMs,
        signal: context.signal,
        maxCaptureBytes: 16 * 1024 * 1024,
        onStdout,
      });
    } catch (error) {
      if (error instanceof ProcessError && error.exitCode === undefined && !context.signal.aborted)
        throw new Error(
          'yt-dlp could not start. Install the downloader engine or choose its executable in Downloader settings.'
        );
      throw new Error(errorMessage(error));
    }
  }

  private async requireFfmpeg(settings: Settings): Promise<void> {
    try {
      await this.processes.run({
        command: settings.videoSubtitles.ffmpegPath || 'ffmpeg',
        args: ['-version'],
        category: 'FFmpeg',
        timeoutMs: 5000,
      });
    } catch {
      throw new Error('FFmpeg is required. Choose ffmpeg.exe in Downloader settings or install it on PATH.');
    }
  }

  private async ffmpeg(settings: Settings, args: string[], context: DownloadContext): Promise<void> {
    try {
      await this.processes.run({
        command: settings.videoSubtitles.ffmpegPath || 'ffmpeg',
        args: ['-hide_banner', '-nostdin', '-y', ...args],
        category: 'Media processing',
        signal: context.signal,
        timeoutMs: 2 * 60 * 60_000,
      });
    } catch (error) {
      throw new Error(errorMessage(error));
    }
  }
}

function isInside(directory: string, path: string): boolean {
  const child = relative(directory, path);
  return !!child && !child.startsWith('..') && !isAbsolute(child);
}

async function publishFile(source: string, directory: string, stem: string, extension: string): Promise<string> {
  for (let index = 0; index < 10000; index++) {
    const destination = join(directory, `${basename(stem)}${index ? ` (${index + 1})` : ''}${extension}`);
    try {
      // Exclusive publication preserves previous downloads even across concurrent app instances.
      try {
        await link(source, destination);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw error;
        await copyFile(source, destination, constants.COPYFILE_EXCL);
      }
      return destination;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('Too many files with the same name in the download folder');
}

export function errorMessage(error: unknown): string {
  if (error instanceof ProcessError && error.diagnostic)
    return error.diagnostic
      .replace(/\u001b\[[\d;]*m/g, '')
      .trim()
      .slice(-2000);
  return error instanceof Error ? error.message : 'Download failed';
}
