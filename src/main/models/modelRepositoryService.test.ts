import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModelRepositoryService } from './modelRepositoryService';
import { defaultConfig } from '../../shared/defaultConfig';

const fixture = vi.hoisted(() => ({ directory: '', run: vi.fn() }));
vi.mock('electron', () => ({
  app: { getPath: () => fixture.directory, getAppPath: () => process.cwd(), isPackaged: false },
}));
vi.mock('../jobs/processRunner', () => ({
  ProcessRunner: class {
    run = fixture.run;
  },
  ProcessError: class extends Error {},
}));
const context = () => ({ id: 'models-job', signal: new AbortController().signal, update: vi.fn() });
let service: ModelRepositoryService;
beforeEach(async () => {
  fixture.directory = await mkdtemp(join(tmpdir(), 'voicy-model-repos-'));
  fixture.run.mockReset();
  service = new ModelRepositoryService({
    config: () => defaultConfig,
    soundRoot: async () => 'G:\\audio',
    faceRoot: async () => 'G:\\COMFY_MODELS',
    token: () => 'private-token',
  });
});
afterEach(async () => {
  await rm(fixture.directory, { recursive: true, force: true });
});

describe('model repository process interface', () => {
  it('passes a fixed revision and configuration through structured arguments and cleans the request', async () => {
    const revision = 'a'.repeat(40);
    const progress = context();
    fixture.run.mockImplementation(async (options) => {
      expect(options.args.slice(-4)).toEqual(['--id', 'qwen-tts', '--revision', revision]);
      const request = JSON.parse(await readFile(options.args[options.args.indexOf('--request') + 1], 'utf8'));
      expect(request.manifest).toBe(join(fixture.directory, 'model-repositories.json'));
      expect(request.root).toBe('G:\\COMFY_MODELS\\voicy-models');
      expect(request.whisper.some((model: { id: string }) => model.id === 'whisper-base')).toBe(true);
      expect(JSON.stringify(request)).not.toContain('private-token');
      expect(options.env.VOICY_MODEL_REPO_TOKEN).toBe('private-token');
      options.onStdout('VOICY_JSON:{"type":"progress","message":"Checking weights","percent":40}\n');
      const result = 'VOICY_JSON:{"type":"result","library":{"root":"G:/models","models":[]}}';
      options.onStdout(result.slice(0, 25));
      options.onStdout(result.slice(25));
    });
    await expect(service.update('qwen-tts', revision, progress)).resolves.toEqual({ root: 'G:/models', models: [] });
    expect(progress.update).toHaveBeenCalledWith('Checking weights', 40);
    expect(await readdir(fixture.directory)).toEqual([]);
  });
  it('rejects unknown repositories and mutable revisions before starting a process', () => {
    expect(() => service.update('unknown', 'a'.repeat(40), context())).toThrow('supported model');
    expect(() => service.update('qwen-tts', 'main', context())).toThrow('Check the model');
    expect(() => service.check('--help', context())).toThrow('supported model');
    expect(fixture.run).not.toHaveBeenCalled();
  });
  it('serializes mutations and unlocks after a diagnostic failure', async () => {
    let started!: () => void;
    let finish!: () => void;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    fixture.run.mockImplementation(async (options) => {
      started();
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      options.onStdout('VOICY_JSON:{"type":"error","error":"Checksum mismatch; old version retained"}\n');
      throw new Error('exit 1');
    });
    const check = service.check('qwen-tts', context());
    const assertion = expect(check).rejects.toThrow('Checksum mismatch');
    await running;
    await expect(service.rollback('qwen-tts', context())).rejects.toThrow('Another model repository');
    finish();
    await assertion;
    expect(await readdir(fixture.directory)).toEqual([]);
  });
});
