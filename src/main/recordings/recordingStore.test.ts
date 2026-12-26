import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { RecordingStore } from './recordingStore';

const fixture = vi.hoisted(() => ({ root: '' }));
vi.mock('electron', () => ({ app: { getPath: () => fixture.root } }));

it('reads, edits, renames and deletes Unicode files and their paired summaries', async ({ onTestFinished }) => {
  fixture.root = await mkdtemp(join(tmpdir(), 'voicy-recordings-'));
  onTestFinished(() => rm(fixture.root, { recursive: true, force: true }));
  const store = new RecordingStore();
  await store.list();
  const id = 'Встреча.txt';
  await writeFile(join(store.getFolder(), id), 'Meeting');
  expect(await store.read(id)).toBe('Meeting');
  await store.write(id, 'Notes');
  await store.saveSummary(id, 'Summary');
  const file = await store.rename(id, '会議 – Café');
  expect(file.id).toBe('会議 – Café.txt');
  expect(await store.read(file.id)).toBe('Notes\n');
  expect(await store.read(file.summaryId!)).toBe('Summary\n');
  await expect(store.rename(file.id, '../escape.txt')).rejects.toThrow();
  for (const invalid of ['../escape.txt', '..\\escape.txt', 'C:escape.txt', 'NUL.txt', 'abc.txt:stream.txt']) {
    await expect(store.write(invalid, 'blocked')).rejects.toThrow();
  }
  await store.delete(file.id);
  expect(await store.list(true)).toEqual([]);
});
