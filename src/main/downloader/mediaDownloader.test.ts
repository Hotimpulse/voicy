import { afterEach, describe, expect, it } from 'vitest';
import { copyFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultConfig } from '../../shared/defaultConfig';
import { ProcessError, ProcessRunner, type ProcessRunOptions } from '../jobs/processRunner';
import { MediaDownloader } from './mediaDownloader';

const directories: string[] = [];
afterEach(async () => {
  for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true });
});

class FixtureProcesses extends ProcessRunner {
  selectors: string[] = [];
  processing: string[][] = [];
  failFirstDownload = false;
  abortDownload?: AbortController;
  async run(options: ProcessRunOptions) {
    const args = options.args ?? [];
    if (options.command === 'node') return { stdout: 'v24.0.0', stderr: '', exitCode: 0 };
    if (options.category === 'FFmpeg') return { stdout: 'ffmpeg', stderr: '', exitCode: 0 };
    if (options.category === 'Media processing') {
      this.processing.push(args);
      await copyFile(args[args.indexOf('-i') + 1], args.at(-1)!);
      return { stdout: '', stderr: '', exitCode: 0 };
    }
    if (args.includes('--dump-single-json'))
      return {
        stdout: JSON.stringify({
          entries: [
            { url: 'https://example.com/first', title: 'First' },
            { url: 'https://example.com/bad', title: 'Unavailable' },
            { url: 'https://example.com/third', title: 'Third' },
          ],
        }),
        stderr: '',
        exitCode: 0,
      };
    this.selectors.push(args[args.indexOf('--format') + 1]);
    if (this.abortDownload) {
      this.abortDownload.abort();
      throw new Error('Download cancelled');
    }
    if (this.failFirstDownload) {
      this.failFirstDownload = false;
      throw new ProcessError('Media download failed', 'Media download', undefined, 1, 'HTTP Error 403: Forbidden');
    }
    if (args.at(-1)?.includes('/bad')) throw new Error('Video unavailable');
    const path = args[args.indexOf('--output') + 1]
      .replace('%(title)s', 'Fixture')
      .replace('%(id)s', '123')
      .replace('%(ext)s', 'mp4');
    await writeFile(path, 'fixture media');
    await writeFile(
      args[args.indexOf('--print-to-file') + 2],
      JSON.stringify({
        filepath: path,
        title: 'Fixture',
        duration: 30,
        requested_formats: [{ acodec: 'aac' }, { acodec: 'aac' }],
      })
    );
    options.onStdout?.('VOICY_PROGRESS:{"status":"downloading","downloaded_bytes":5,');
    options.onStdout?.('"total_bytes":10}\n');
    return { stdout: '', stderr: '', exitCode: 0 };
  }
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'voicy-downloader-test-'));
  directories.push(root);
  const processes = new FixtureProcesses();
  const service = new MediaDownloader(join(root, 'state'), join(root, 'output'), processes);
  await service.initialize();
  const statuses: string[] = [];
  const controller = new AbortController();
  const context = { signal: controller.signal, update: (message: string) => statuses.push(message) };
  return { root, processes, service, context, controller, statuses };
}

describe('MediaDownloader', () => {
  it('preserves existing files and persists the actual final filenames across restarts', async () => {
    const { root, service, context, processes } = await fixture();
    const request = { url: 'https://example.com/video', videoFormatId: 'combined', audioFormatId: 'combined' };
    const first = await service.download(request, defaultConfig, context);
    const second = await service.download(request, defaultConfig, context);
    expect(second.filePath).not.toBe(first.filePath);
    expect(await readFile(first.filePath, 'utf8')).toBe('fixture media');
    expect(await readdir(join(root, 'output'))).toHaveLength(2);
    const reopened = new MediaDownloader(join(root, 'state'), join(root, 'output'), processes);
    await reopened.initialize();
    expect(reopened.listHistory().map((entry) => entry.filePath)).toEqual([second.filePath, first.filePath]);
  });
  it('refreshes expired URLs once and never records cancelled partial downloads', async () => {
    const { service, context, processes, controller, root, statuses } = await fixture();
    processes.failFirstDownload = true;
    await service.download({ url: 'https://example.com/video', videoFormatId: 'v' }, defaultConfig, context);
    expect(statuses).toContain('Refreshing expired media URLs and retrying');
    processes.abortDownload = controller;
    await expect(
      service.download({ url: 'https://example.com/video', videoFormatId: 'v' }, defaultConfig, context)
    ).rejects.toThrow('cancelled');
    expect(service.listHistory()).toHaveLength(1);
    expect((await readdir(join(root, 'output'))).some((name) => name.startsWith('.voicy-download-'))).toBe(false);
  });
  it('reports failed batch entries and retains successes using quality preferences', async () => {
    const { service, context, processes } = await fixture();
    const result = await service.batch('https://example.com/playlist', 3, defaultConfig, context);
    expect(result.completed).toHaveLength(2);
    expect(result.failed).toEqual([{ title: 'Unavailable', message: 'Video unavailable' }]);
    expect(service.listHistory()).toHaveLength(2);
    expect(processes.selectors[0]).toContain('height<=1080');
    expect(processes.selectors[0]).toContain('abr<=128');
  });
  it('maps the chosen audio instead of retaining a muxed format’s original track', async () => {
    const { service, context, processes } = await fixture();
    await service.download(
      { url: 'https://example.com/video', videoFormatId: 'combined', audioFormatId: 'chosen' },
      defaultConfig,
      context
    );
    expect(processes.processing[0]).toContain('0:a:1?');
  });
  it('trims after downloading local media and rejects a range past the source duration', async () => {
    const { service, context, processes } = await fixture();
    const result = await service.download(
      { url: 'https://example.com/video', audioFormatId: 'a', clip: { startSeconds: 2, endSeconds: 6 } },
      defaultConfig,
      context
    );
    expect(result.filePath).toMatch(/\[audio\] \[2-6s\]\.mp3$/);
    expect(processes.processing[0].indexOf('-ss')).toBeGreaterThan(processes.processing[0].indexOf('-i'));
    await expect(
      service.download(
        { url: 'https://example.com/video', videoFormatId: 'v', clip: { startSeconds: 0, endSeconds: 60 } },
        defaultConfig,
        context
      )
    ).rejects.toThrow('past the end');
  });
});
