import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MusicLoopGenerator } from './musicLoopGenerator';
import { ProcessRunner } from '../jobs/processRunner';
import { defaultConfig } from '../../shared/defaultConfig';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'voicy-loop-'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

it.each([0, 4])(
  'keeps a 2-second source within the Windows command limit with a %ss blend',
  async (crossfadeSeconds) => {
    const path = join(dir, 'a short clip.wav');
    await writeFile(path, '');
    const runner = vi.spyOn(ProcessRunner.prototype, 'run').mockResolvedValue({
      stdout: JSON.stringify({ format: { duration: '2' } }),
      stderr: '',
      exitCode: 0,
    });
    const result = await new MusicLoopGenerator().generate(
      path,
      { ...defaultConfig.musicLoop, durationSeconds: 828.8, crossfadeSeconds },
      defaultConfig,
      () => {}
    );
    expect(result.copies).toBeGreaterThan(400);
    const render = runner.mock.calls.find(([options]) => options.command === 'ffmpeg')![0];
    expect(render.args!.join(' ').length).toBeLessThan(32767);
  }
);

const hasTools = ['ffmpeg', 'ffprobe'].every(
  (tool) => spawnSync(tool, ['-version'], { windowsHide: true }).status === 0
);
it.runIf(hasTools).each([0, 0.02])(
  'renders a short repeating ramp to the requested sample count with a %ss blend',
  async (crossfadeSeconds) => {
    const input = join(dir, 'ramp.wav');
    const source = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=t*10-0.5:s=48000:d=0.1', input], {
      windowsHide: true,
    });
    expect(source.status, source.stderr?.toString()).toBe(0);
    const result = await new MusicLoopGenerator().generate(
      input,
      {
        outputDirectory: dir,
        durationSeconds: 15.375,
        fadeInSeconds: 0,
        fadeOutSeconds: 0,
        crossfadeSeconds,
      },
      defaultConfig,
      () => {}
    );
    const wav = await readFile(result.outputPath);
    const start = wav.indexOf('data') + 8;
    expect(wav.length - start).toBe(738000 * 4);
    // A repeated ramp jumps from positive to negative at each hard cut.
    let largestJump = 0;
    let peak = 0;
    for (let i = start + 4; i < wav.length; i += 4) {
      largestJump = Math.max(largestJump, Math.abs(wav.readInt16LE(i) - wav.readInt16LE(i - 4)));
      peak = Math.max(peak, wav.readInt16LE(i));
    }
    expect(peak).toBeGreaterThan(5000);
    if (crossfadeSeconds) expect(largestJump).toBeLessThan(100);
    else expect(largestJump).toBeGreaterThan(10000);
  },
  15000
);
