import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalWhisperTranscriber } from './localWhisperTranscriber';
import { defaultConfig } from '../../shared/defaultConfig';

const fixture = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('../jobs/processRunner', () => ({
  ProcessRunner: class {
    run = fixture.run;
  },
}));
let root: string;
let path: string;
beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(join(tmpdir(), 'voicy-whisper-test-'));
  path = join(root, 'segment.wav');
  await writeFile(path, 'original complete audio');
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function transcriber() {
  return new LocalWhisperTranscriber(
    { getStatus: async () => ({ downloaded: true, path: 'model.bin' }) } as never,
    { getStatus: async () => ({ downloaded: true }), getExecutablePath: () => 'whisper-cli.exe' } as never
  );
}

describe('final local transcription', () => {
  it('reads the complete output file without a fixed processing deadline and preserves source audio', async () => {
    const text = 'Final words. '.repeat(10000);
    fixture.run.mockImplementationOnce(async () => {
      await writeFile(path.replace('.wav', '.txt'), text);
    });
    const abort = new AbortController();
    expect(await transcriber().transcribeFile(path, defaultConfig, abort.signal)).toBe(text);
    const options = fixture.run.mock.calls[0][0];
    expect(options.timeoutMs).toBeUndefined();
    expect(options.signal).toBe(abort.signal);
    expect(options.args).toContain(path);
    expect(await readFile(path, 'utf8')).toBe('original complete audio');
  });

  it('preserves the input file on engine failure and refuses cancelled work before launching a process', async () => {
    fixture.run.mockRejectedValueOnce(new Error('engine failure'));
    await expect(transcriber().transcribeFile(path, defaultConfig, new AbortController().signal)).rejects.toThrow(
      'engine failure'
    );
    expect(await readFile(path, 'utf8')).toBe('original complete audio');
    const abort = new AbortController();
    abort.abort();
    await expect(transcriber().transcribeFile(path, defaultConfig, abort.signal)).rejects.toThrow();
    expect(fixture.run).toHaveBeenCalledOnce();
  });
});
