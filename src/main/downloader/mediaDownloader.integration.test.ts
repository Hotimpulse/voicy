import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { defaultConfig } from '../../shared/defaultConfig';
import { MediaDownloader } from './mediaDownloader';
import { ProcessRunner } from '../jobs/processRunner';

// Opt in on a workstation with yt-dlp, ffmpeg and ffprobe on PATH. No public service is contacted.
it.runIf(process.env.VOICY_DOWNLOADER_SMOKE === '1')(
  'downloads, previews, trims and converts actual media through yt-dlp and FFmpeg',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'voicy-download-smoke-'));
    const processes = new ProcessRunner();
    const source = join(root, 'source.mp4');
    await processes.run({
      command: 'ffmpeg',
      args: [
        '-hide_banner',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=size=320x180:rate=24',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=44100',
        '-t',
        '3',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        source,
      ],
      category: 'Fixture media',
      timeoutMs: 10000,
    });
    const server = createServer(async (request, response) => {
      const size = (await stat(source)).size;
      const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Number(range[2]) : size - 1;
      response.writeHead(range ? 206 : 200, {
        'Content-Type': 'video/mp4',
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
      });
      if (request.method === 'HEAD') response.end();
      else createReadStream(source, { start, end }).pipe(response);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as { port: number };
    const url = `http://127.0.0.1:${address.port}/fixture.mp4`;
    const service = new MediaDownloader(join(root, 'state'), join(root, 'downloads'));
    const context = { signal: new AbortController().signal, update: () => undefined };
    const probe = async (path: string) =>
      JSON.parse(
        (
          await processes.run({
            command: 'ffprobe',
            args: ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path],
            category: 'Probe output',
            timeoutMs: 10000,
          })
        ).stdout
      ) as { streams: { codec_type: string }[]; format: { duration: string } };
    try {
      await service.initialize();
      const info = await service.inspect(url, defaultConfig, context);
      expect(info.videoFormats.length).toBeGreaterThan(0);
      expect(info.audioFormats.length).toBeGreaterThan(0);
      const videoId = info.videoFormats[0].id;
      const audioId = info.audioFormats[0].id;
      const full = await service.download(
        { url, videoFormatId: videoId, audioFormatId: audioId },
        defaultConfig,
        context
      );
      expect((await readFile(full.filePath)).length).toBeGreaterThan(1000);
      const silent = await service.download(
        { url, videoFormatId: videoId, clip: { startSeconds: 0.5, endSeconds: 1.5 } },
        defaultConfig,
        context
      );
      const silentInfo = await probe(silent.filePath);
      expect(silentInfo.streams.map((stream) => stream.codec_type)).toEqual(['video']);
      expect(Number(silentInfo.format.duration)).toBeCloseTo(1, 1);
      const mp3 = await service.download(
        { url, audioFormatId: audioId, clip: { startSeconds: 0.5, endSeconds: 1.5 } },
        defaultConfig,
        context
      );
      const audioInfo = await probe(mp3.filePath);
      expect(mp3.filePath).toMatch(/\.mp3$/);
      expect(audioInfo.streams.map((stream) => stream.codec_type)).toEqual(['audio']);
      expect(Number(audioInfo.format.duration)).toBeCloseTo(1, 1);
      const preview = await service.preview(url, defaultConfig, context);
      expect((await probe(preview)).streams.some((stream) => stream.codec_type === 'video')).toBe(true);
      await service.releasePreview(preview);
      expect(service.listHistory()).toHaveLength(3);
      expect((await readdir(join(root, 'downloads'))).some((name) => name.startsWith('.voicy-download-'))).toBe(false);
    } finally {
      await service.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  },
  120000
);
