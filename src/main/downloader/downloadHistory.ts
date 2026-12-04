import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { MediaDownloadHistoryEntry } from '../../shared/types';

export class DownloadHistory {
  private entries: MediaDownloadHistoryEntry[] = [];
  private writes: Promise<void> = Promise.resolve();
  constructor(private readonly path: string) {}

  async load(): Promise<void> {
    try {
      const stored: unknown = JSON.parse(await readFile(this.path, 'utf8'));
      if (Array.isArray(stored)) this.entries = stored.filter(isEntry).slice(0, 500);
    } catch {
      /* A missing or damaged history must not prevent downloading. */
    }
  }

  list(): MediaDownloadHistoryEntry[] {
    return structuredClone(this.entries);
  }

  async add(entry: MediaDownloadHistoryEntry): Promise<void> {
    this.entries = [entry, ...this.entries].slice(0, 500);
    const snapshot = JSON.stringify(this.entries, null, 2);
    const write = async (): Promise<void> => {
      await mkdir(dirname(this.path), { recursive: true });
      const temporary = `${this.path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, snapshot, 'utf8');
        await rename(temporary, this.path);
      } finally {
        await rm(temporary, { force: true });
      }
    };
    const queued = this.writes.then(write, write);
    this.writes = queued.catch(() => undefined);
    await queued;
  }
}

function isEntry(value: unknown): value is MediaDownloadHistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const item = value as MediaDownloadHistoryEntry;
  return (
    typeof item.id === 'string' &&
    typeof item.filePath === 'string' &&
    typeof item.title === 'string' &&
    typeof item.url === 'string' &&
    typeof item.createdAt === 'string' &&
    Number.isFinite(item.sizeBytes) &&
    ['video-audio', 'video-only', 'audio-only'].includes(item.mode)
  );
}
