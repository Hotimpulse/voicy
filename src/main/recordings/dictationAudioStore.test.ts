import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DictationAudioStore } from './dictationAudioStore';

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }));
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'voicy-capture-test-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('disk-backed dictation audio', () => {
  it('keeps every PCM sample in order across segments and concurrent appends, including the final tail', async () => {
    const store = new DictationAudioStore('test-session', root, 8);
    const samples = Array.from({ length: 53 }, (_, index) => (index - 26) / 32);
    const pending: Promise<void>[] = [];
    for (let offset = 0; offset < samples.length; offset += 5) {
      pending.push(
        store.append({
          audio: new Float32Array(samples.slice(offset, offset + 5)).buffer,
          sessionId: 'test-session',
          sampleRate: 16000,
        })
      );
    }
    const paths = await store.finish(); // Finish must drain all prior writes, not just the last completed one.
    await Promise.all(pending);
    expect(paths).toHaveLength(7);
    const actual: number[] = [];
    for (const path of paths) {
      const wav = await readFile(path);
      expect(wav.toString('ascii', 0, 4)).toBe('RIFF');
      expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
      expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
      expect(wav.readUInt32LE(24)).toBe(16000);
      expect(wav.length).toBeLessThanOrEqual(60);
      for (let offset = 44; offset < wav.length; offset += 2) actual.push(wav.readInt16LE(offset));
    }
    expect(actual).toEqual(samples.map((sample) => Math.round(sample * (sample < 0 ? 0x8000 : 0x7fff))));
    // Acknowledged audio remains recoverable until the entire transcript has been delivered.
    await expect(stat(paths[0])).resolves.toBeDefined();
    await store.discard();
    await expect(stat(store.folder)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('produces valid recoverable WAVs before Stop and resamples device-rate audio', async () => {
    const store = new DictationAudioStore('test-session', root);
    await store.append({
      sessionId: 'test-session',
      audio: new Float32Array(4800).fill(0.25).buffer,
      sampleRate: 48000,
    });
    const wav = await readFile(join(store.folder, '000001.wav'));
    expect(wav.readUInt32LE(40)).toBe(1600 * 2);
    expect(wav.length).toBe(44 + 1600 * 2);
    await store.finish();
  });

  it('fails the whole recording after storage failure instead of returning a truncated success', async () => {
    const blocker = join(root, 'blocker');
    await writeFile(blocker, 'not a directory');
    const store = new DictationAudioStore('test-session', blocker);
    const chunk = { sessionId: 'test-session', audio: new Float32Array([0.1]).buffer, sampleRate: 16000 };
    await expect(store.append(chunk)).rejects.toThrow();
    await expect(store.append(chunk)).rejects.toThrow();
    await expect(store.finish()).rejects.toThrow();
  });

  it.each([48000, 44100, 8000])(
    'preserves resampling duration and waveform across chunk boundaries at %i Hz',
    async (rate) => {
      const samples = Float32Array.from({ length: rate }, (_, index) => Math.sin(index / 50) * 0.4);
      const whole = new DictationAudioStore('whole', root);
      const chunked = new DictationAudioStore('chunked', root);
      await whole.append({ sessionId: 'whole', audio: samples.buffer, sampleRate: rate });
      for (let index = 0; index < samples.length; index += 2048) {
        await chunked.append({
          sessionId: 'chunked',
          audio: samples.slice(index, index + 2048).buffer,
          sampleRate: rate,
        });
      }
      const [wholePath] = await whole.finish();
      const [chunkedPath] = await chunked.finish();
      const expected = await readFile(wholePath);
      const actual = await readFile(chunkedPath);
      expect(actual.length).toBe(44 + 16000 * 2);
      expect(actual.equals(expected)).toBe(true);
    }
  );
});
