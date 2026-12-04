import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FaceSwapService } from './faceSwapService';
import { defaultConfig } from '../../shared/defaultConfig';
import type { FaceSwapRequest } from '../../shared/faceSwap';

vi.mock('electron', () => ({ app: { getPath: () => '.', isPackaged: false } }));
const fixture = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('../jobs/processRunner', () => ({
  ProcessRunner: class {
    run = fixture.run;
  },
  ProcessError: class extends Error {},
}));
let directory: string;
let service: FaceSwapService;
const context = () => ({ id: 'test-job', signal: new AbortController().signal, update: vi.fn() });

beforeEach(async () => {
  fixture.run.mockReset();
  directory = await mkdtemp(join(tmpdir(), 'voicy-face-swap-'));
  service = new FaceSwapService(directory);
  await service.saveSettings({
    root: join(directory, 'models'),
    outputDirectory: join(directory, 'output'),
    pythonPath: 'python',
  });
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('face swap process integration', () => {
  it('parses split status records and retains saved paths', async () => {
    fixture.run.mockImplementation(async (options) => {
      const line = `VOICY_JSON:${JSON.stringify({ type: 'result', status: { version: '3.9.2', installed: true, cudaAvailable: false, diagnostic: 'Missing CUDA DLL', models: [] } })}`;
      options.onStdout(line.slice(0, 30));
      options.onStdout(line.slice(30));
    });
    const status = await service.getStatus(defaultConfig);
    expect(status.cudaAvailable).toBe(false);
    expect(status.diagnostic).toBe('Missing CUDA DLL');
    expect(status.settings.root).toBe(join(directory, 'models'));
  });
  it('serializes GPU jobs and prevents setup changes until they finish', async () => {
    let finish!: () => void;
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    fixture.run.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
          started();
        })
    );
    const install = service.install('hyperswap_1a_256', defaultConfig, context());
    await running;
    await expect(service.install('inswapper_128_fp16', defaultConfig, context())).rejects.toThrow('already running');
    await expect(service.saveSettings({})).rejects.toThrow('current face swap job');
    finish();
    await install;
    expect(fixture.run).toHaveBeenCalledOnce();
  });
  it('surfaces the worker diagnostic and allows repair after failure', async () => {
    fixture.run
      .mockImplementationOnce(async (options) => {
        options.onStdout('VOICY_JSON:{"type":"error","error":"Model hash mismatch: repair download"}\n');
        throw new Error('exit code 1');
      })
      .mockResolvedValueOnce({});
    await expect(service.install('hyperswap_1a_256', defaultConfig, context())).rejects.toThrow('repair download');
    await expect(service.install('hyperswap_1a_256', defaultConfig, context())).resolves.toBeUndefined();
  });
  it('passes portrait paths through a JSON file and cleans only its own cancelled output', async () => {
    const sourcePath = join(directory, 'portrait with spaces.jpg');
    const targetPath = join(directory, 'video.mp4');
    await writeFile(sourcePath, 'portrait');
    await writeFile(targetPath, 'video');
    const settings = await service.getSettings();
    await mkdir(settings.outputDirectory);
    await writeFile(join(settings.outputDirectory, 'keep-other-job.mp4'), 'keep');
    const temporary = join(settings.root, 'facefusion', 'temp', 'test-job');
    await mkdir(temporary, { recursive: true });
    const controller = new AbortController();
    const request: FaceSwapRequest = {
      sourcePath,
      targetPath,
      model: 'hyperswap_1a_256',
      selection: 'reference',
      facePosition: 0,
      startSeconds: 0,
      preview: true,
      pixelBoost: 256,
    };
    fixture.run.mockImplementation(async (options) => {
      const requestPath = options.args[options.args.indexOf('--request') + 1];
      expect(JSON.parse(await readFile(requestPath, 'utf8'))).toEqual(request);
      expect(options.args).not.toContain(sourcePath);
      await writeFile(join(settings.outputDirectory, 'video-test-job.mp4'), 'partial');
      controller.abort();
      throw new Error('process cancelled');
    });
    await expect(service.generate(request, defaultConfig, { ...context(), signal: controller.signal })).rejects.toThrow(
      'cancelled'
    );
    expect(await readdir(settings.outputDirectory)).toEqual(['keep-other-job.mp4']);
    expect(await readdir(join(directory, 'face-swap-jobs'))).toEqual([]);
    await expect(readdir(temporary)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
