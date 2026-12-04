import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { VoiceVariantStore } from './voiceVariantStore';

vi.mock('electron', () => ({ app: { getPath: () => process.env.VOICY_VOICE_TEST_ROOT } }));

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'voicy-voice-store-test-'));
  process.env.VOICY_VOICE_TEST_ROOT = root;
});

afterEach(async () => {
  delete process.env.VOICY_VOICE_TEST_ROOT;
  await rm(root, { recursive: true, force: true });
});

describe('VoiceVariantStore', () => {
  it('keeps a saved voice usable after the original recording is removed', async () => {
    const source = join(root, 'original.wav');
    await writeFile(source, 'audio content');
    const store = new VoiceVariantStore();
    const voice = await store.save({
      name: 'Warm voice',
      audioPath: source,
      referenceText: 'These are the spoken words.',
      speed: 1.1,
    });
    await rm(source);

    const reopened = new VoiceVariantStore();
    expect(await reopened.list()).toEqual([voice]);
    expect(await readFile(voice.audioPath, 'utf-8')).toBe('audio content');

    const updated = await reopened.save({
      id: voice.id,
      name: 'Warm voice',
      audioPath: voice.audioPath,
      referenceText: 'These are the corrected words.',
      speed: 1.2,
    });
    expect(updated.id).toBe(voice.id);
    expect(updated.audioPath).toBe(voice.audioPath);
    expect((await reopened.get(voice.id)).referenceText).toBe('These are the corrected words.');
  });

  it('removes a saved recording without touching another variant', async () => {
    const source = join(root, 'original.wav');
    await writeFile(source, 'audio content');
    const store = new VoiceVariantStore();
    const first = await store.save({ name: 'First', audioPath: source, referenceText: 'First words', speed: 1 });
    const second = await store.save({ name: 'Second', audioPath: source, referenceText: 'Second words', speed: 1 });

    await store.remove(first.id);
    expect(await store.list()).toEqual([second]);
    await expect(stat(first.audioPath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(second.audioPath, 'utf-8')).toBe('audio content');
  });
});
