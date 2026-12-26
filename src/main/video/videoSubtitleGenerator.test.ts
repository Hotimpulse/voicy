import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { VideoSubtitleGenerator } from './videoSubtitleGenerator';
import { ProcessRunner } from '../jobs/processRunner';
import { defaultConfig } from '../../shared/defaultConfig';

const fixture = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => fixture.root } }));

it('transcribes each WAV from zero and shifts SRT and text by the actual FFmpeg boundaries', async ({
  onTestFinished,
}) => {
  fixture.root = await mkdtemp(join(tmpdir(), 'voicy-captions-'));
  onTestFinished(() => rm(fixture.root, { recursive: true, force: true }));
  const video = join(fixture.root, 'video.mp4');
  await writeFile(video, '');
  const process = vi.spyOn(ProcessRunner.prototype, 'run').mockImplementation(async ({ command, args = [] }) => {
    const value = (flag: string) => args[args.indexOf(flag) + 1];
    if (command === 'ffmpeg') {
      const rows = ['chunk-00000.wav,0,60.032', 'chunk-00001.wav,60.032,120', 'chunk-00002.wav,120,130'];
      for (const row of rows) await writeFile(join(dirname(args.at(-1)!), row.split(',')[0]), '');
      if (args.includes('-segment_list')) await writeFile(value('-segment_list'), rows.join('\r\n') + '\r\n');
    } else {
      const seek = args.includes('-ot') ? Number(value('-ot')) : 0;
      const srt = seek ? '' : '1\n00:00:01,000 --> 00:00:02,000\nSpeech\n';
      await writeFile(value('-of') + '.srt', srt);
    }
    return { exitCode: 0, stdout: '', stderr: '' };
  });
  onTestFinished(() => {
    process.mockRestore();
  });
  const generator = new VideoSubtitleGenerator(
    { getStatus: async () => ({ downloaded: true, path: 'model.bin' }) } as never,
    { getExecutablePath: () => 'whisper', getStatus: async () => ({ downloaded: true }) } as never
  );
  const result = await generator.generate(
    video,
    { ...defaultConfig.videoSubtitles, chunkMinutes: 1 },
    defaultConfig,
    () => {}
  );
  expect(result.chunks).toBe(3);
  const srt = await readFile(result.srtPath, 'utf8');
  expect(srt).toContain('00:01:01,032 --> 00:01:02,032');
  expect(srt).toContain('00:02:01,000 --> 00:02:02,000');
  expect(await readFile(result.txtPath, 'utf8')).toBe(
    '[00:00:01.000 --> 00:00:02.000] Speech\n[00:01:01.032 --> 00:01:02.032] Speech\n[00:02:01.000 --> 00:02:02.000] Speech\n'
  );
});
