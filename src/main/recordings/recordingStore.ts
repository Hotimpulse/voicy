import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { RecordingTextFile } from '../../shared/types';

export class RecordingStore {
  private readonly folder = join(app.getPath('userData'), 'recordings');

  getFolder(): string {
    return this.folder;
  }

  async saveTranscript(text: string): Promise<RecordingTextFile | undefined> {
    const cleaned = text.trim();
    if (!cleaned) return undefined;

    await mkdir(this.folder, { recursive: true });
    const createdAt = new Date();
    const id = `${formatStamp(createdAt)}-${randomUUID().slice(0, 8)}.txt`;
    const path = join(this.folder, id);
    const handle = await open(path, 'wx');
    try {
      await handle.writeFile(`${cleaned}\n`, 'utf-8');
    } finally {
      await handle.close();
    }
    return this.toRecordingFile(id, createdAt);
  }

  async list(includeSummaries = false): Promise<RecordingTextFile[]> {
    await mkdir(this.folder, { recursive: true });
    const names = await readdir(this.folder);
    const files = await Promise.all(
      names
        .filter((name) => name.toLowerCase().endsWith('.txt'))
        .filter((name) => includeSummaries || !name.toLowerCase().endsWith('_summary.txt'))
        .map(async (name) => this.toRecordingFile(name))
    );

    return files.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async saveSummary(sourceId: string, summary: string): Promise<RecordingTextFile> {
    if (!isSafeTextFileId(sourceId)) throw new Error('Invalid recording file name.');
    const summaryId = sourceId.replace(/\.txt$/i, '_summary.txt');
    const path = join(this.folder, summaryId);
    await writeFile(path, `${summary.trim()}\n`, 'utf-8');
    return this.toRecordingFile(summaryId);
  }

  async read(id: string): Promise<string> {
    if (!isSafeTextFileId(id)) return '';
    return readFile(join(this.folder, id), 'utf-8');
  }

  async write(id: string, text: string): Promise<RecordingTextFile> {
    if (!isSafeTextFileId(id)) throw new Error('Invalid recording file name.');
    await writeFile(join(this.folder, id), text.endsWith('\n') ? text : `${text}\n`, 'utf-8');
    return this.toRecordingFile(id);
  }

  async rename(id: string, nextName: string): Promise<RecordingTextFile> {
    if (!isSafeTextFileId(id)) throw new Error('Invalid recording file name.');
    const nextId = normalizeTextFileName(nextName);
    if (!isSafeTextFileId(nextId)) throw new Error('Use a simple .txt file name.');
    if (id === nextId) return this.toRecordingFile(id);

    const currentPath = join(this.folder, id);
    const nextPath = join(this.folder, nextId);
    const summaryId = id.toLowerCase().endsWith('_summary.txt') ? '' : id.replace(/\.txt$/i, '_summary.txt');
    const nextSummaryId = nextId.toLowerCase().endsWith('_summary.txt')
      ? ''
      : nextId.replace(/\.txt$/i, '_summary.txt');
    await assertDoesNotExist(nextPath);
    if (summaryId && nextSummaryId) {
      await assertDoesNotExist(join(this.folder, nextSummaryId));
    }

    await rename(currentPath, nextPath);

    if (summaryId && nextSummaryId) {
      await renameIfExists(join(this.folder, summaryId), join(this.folder, nextSummaryId));
    }

    return this.toRecordingFile(nextId);
  }

  async delete(id: string): Promise<void> {
    if (!isSafeTextFileId(id)) throw new Error('Invalid recording file name.');
    await unlinkIfExists(join(this.folder, id));

    if (!id.toLowerCase().endsWith('_summary.txt')) {
      await unlinkIfExists(join(this.folder, id.replace(/\.txt$/i, '_summary.txt')));
    }
  }

  private async toRecordingFile(id: string, fallbackCreatedAt?: Date): Promise<RecordingTextFile> {
    const path = join(this.folder, id);
    const details = await stat(path);
    return {
      id,
      name: id,
      path,
      createdAt: (fallbackCreatedAt ?? details.birthtime).toISOString(),
      sizeBytes: details.size,
      summaryId: id.toLowerCase().endsWith('_summary.txt') ? undefined : id.replace(/\.txt$/i, '_summary.txt'),
    };
  }
}

function formatStamp(date: Date): string {
  const part = (value: number): string => value.toString().padStart(2, '0');
  return (
    [date.getFullYear(), part(date.getMonth() + 1), part(date.getDate())].join('-') +
    `_${part(date.getHours())}-${part(date.getMinutes())}-${part(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3, '0')}`
  );
}

function isSafeTextFileId(id: string): boolean {
  return (
    /^[^<>:"/\\|?*\p{Cc}]+\.txt$/iu.test(id) &&
    !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *\./i.test(id) &&
    !id.includes('..') &&
    basename(id) === id
  );
}

function normalizeTextFileName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';
  return trimmed.toLowerCase().endsWith('.txt') ? trimmed : `${trimmed}.txt`;
}

async function assertDoesNotExist(path: string): Promise<void> {
  try {
    await stat(path);
    throw new Error('A file with that name already exists.');
  } catch (error) {
    if (error instanceof Error && error.message === 'A file with that name already exists.') throw error;
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function renameIfExists(from: string, to: string): Promise<void> {
  try {
    await assertDoesNotExist(to);
    await rename(from, to);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') throw error;
  }
}

async function unlinkIfExists(path: string): Promise<void> {
  try {
    await unlink(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
