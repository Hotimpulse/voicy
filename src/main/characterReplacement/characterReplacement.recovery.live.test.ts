import { expect, it, vi } from 'vitest';
import { copyFile, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { CharacterReplacementService } from './characterReplacementService';
import { ProcessRunner } from '../jobs/processRunner';
import { defaultConfig } from '../../shared/defaultConfig';
import type { CharacterReplacementRun } from '../../shared/characterReplacement';

vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => process.cwd(), isPackaged: false } }));

// Copies the receipt and native output into an isolated workspace. Never submits a
// GPU job or changes the real app's settings, manifest, or completed clips.
it.runIf(Boolean(process.env.VOICY_CHARACTER_RECOVER_RUN))(
  'recovers the real saved batch with FFmpeg while ComfyUI is offline',
  async () => {
    const run: CharacterReplacementRun = JSON.parse(await readFile(process.env.VOICY_CHARACTER_RECOVER_RUN!, 'utf8'));
    expect(run.request).toBeDefined();
    expect(run.segments.length).toBeGreaterThan(0);
    const originalOutput = dirname(run.segments[0].outputPath);
    let receipt: any;
    for (const name of await readdir(originalOutput)) {
      if (!/^[\da-f-]{36}-pending\.json$/i.test(name)) continue;
      const candidate = JSON.parse(await readFile(join(originalOutput, name), 'utf8'));
      if (candidate.promptId === run.pendingPromptId) {
        receipt = candidate;
        break;
      }
    }
    expect(receipt?.id).toMatch(/^[\da-f-]{36}$/i);
    const root = await mkdtemp(join(process.cwd(), 'tmp', 'character-live', 'resume-check-'));
    const outputDirectory = join(root, 'output');
    await mkdir(outputDirectory);
    await copyFile(join(originalOutput, receipt.id + '.mp4'), join(outputDirectory, receipt.id + '.mp4'));
    await writeFile(join(outputDirectory, receipt.id + '-pending.json'), JSON.stringify(receipt));
    await writeFile(join(root, 'character-replacement-run.json'), JSON.stringify(run));
    const processes = new ProcessRunner();
    const transport = vi.fn(async (_input: string | URL | Request) => {
      throw new TypeError('ComfyUI deliberately offline during recovery verification');
    });
    const service = new CharacterReplacementService(root, processes, transport, () => ({
      setPromptId() {},
      close() {},
    }));
    await service.saveSettings({ comfyPath: root, modelDirectory: join(root, 'models', 'ComfyUI'), outputDirectory });
    const result = await service.resume(run.id, defaultConfig, {
      id: 'real-recovery',
      signal: new AbortController().signal,
      update() {},
    });
    const inspected = await processes.run({
      command: 'ffprobe',
      category: 'verify recovered video',
      args: [
        '-v',
        'error',
        '-show_entries',
        'format=duration:stream=codec_type,width,height',
        '-of',
        'json',
        result.outputPath,
      ],
      timeoutMs: 15000,
    });
    const media = JSON.parse(inspected.stdout);
    expect(Number(media.format.duration)).toBeCloseTo(run.totalSeconds, 1);
    expect(media.streams.map((stream: any) => stream.codec_type)).toEqual(['video', 'audio']);
    await processes.run({
      command: 'ffmpeg',
      category: 'decode recovered video',
      args: ['-v', 'error', '-i', result.outputPath, '-f', 'null', '-'],
      timeoutMs: 60000,
    });
    expect((await service.getProgress()).run).toMatchObject({ state: 'completed', completedSeconds: run.totalSeconds });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(String(transport.mock.calls[0][0])).toContain('/history/');
    await writeFile(
      join(root, 'verified-recovery.json'),
      JSON.stringify({ result, media, fullDecode: 'passed', gpuSubmissions: 0 }, null, 2)
    );
    console.log('Verified real resume output:', result.outputPath);
  },
  120000
);
