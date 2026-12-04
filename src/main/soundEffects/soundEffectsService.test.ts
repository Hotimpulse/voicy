import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultConfig } from '../../shared/defaultConfig';
import { SoundEffectsService } from './soundEffectsService';

const fixture = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('electron', () => ({
  app: { getPath: () => '.', getAppPath: () => process.cwd(), isPackaged: false },
}));
vi.mock('../jobs/processRunner', () => ({
  ProcessRunner: class {
    run = fixture.run;
  },
  ProcessError: class extends Error {},
}));

beforeEach(() => vi.clearAllMocks());

describe('sound effects model installation', () => {
  it.each([true, false])('reuses an installed environment (%s) when repairing a download', async (installed) => {
    fixture.run.mockImplementation(async (options) => {
      if (options.args.includes('status')) {
        options.onStdout(
          `VOICY_JSON:${JSON.stringify({
            type: 'result',
            status: { models: [{ id: 'mmaudio', environmentInstalled: installed }] },
          })}\n`
        );
      }
    });
    const service = new SoundEffectsService();
    await service.install('mmaudio', defaultConfig, { signal: new AbortController().signal, update: vi.fn() });
    const commands = fixture.run.mock.calls.map(([options]) => options.args[2]);
    expect(commands).toEqual(installed ? ['status', 'download'] : ['status', 'install', 'download']);
  });

  it('reports status engine failures instead of pretending every model is uninstalled', async () => {
    fixture.run.mockRejectedValue(new Error('Python could not start'));
    await expect(new SoundEffectsService().getStatus(defaultConfig)).rejects.toThrow('Python could not start');
  });
});
