import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { SaveVoiceVariantInput, VoiceVariant } from '../../shared/types';

const AUDIO_EXTENSIONS = new Set(['.wav', '.flac', '.mp3', '.m4a', '.ogg']);

interface StoredVoiceVariant extends Omit<VoiceVariant, 'audioPath'> {
  audioFile: string;
}

export class VoiceVariantStore {
  private readonly folder = join(app.getPath('userData'), 'chat-tts-voices');
  private readonly manifest = join(this.folder, 'variants.json');
  private queue: Promise<unknown> = Promise.resolve();

  async list(): Promise<VoiceVariant[]> {
    const entries = await this.readEntries();
    return entries.map((entry) => this.toPublic(entry)).sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(id: string): Promise<VoiceVariant> {
    const entry = (await this.readEntries()).find((item) => item.id === id);
    if (!entry) throw new Error('Saved voice was not found');
    const voice = this.toPublic(entry);
    await stat(voice.audioPath).catch(() => {
      throw new Error(`The recording for “${voice.name}” is missing`);
    });
    return voice;
  }

  save(input: SaveVoiceVariantInput): Promise<VoiceVariant> {
    return this.enqueue(async () => {
      const name = input.name.trim();
      const referenceText = input.referenceText.trim();
      if (!name || name.length > 100) throw new Error('Enter a voice name (up to 100 characters)');
      if (!referenceText) throw new Error('Confirm the words spoken in the recording before saving');
      if (!Number.isFinite(input.speed) || input.speed < 0.75 || input.speed > 1.5)
        throw new Error('Voice speed must be between 0.75× and 1.5×');
      const extension = extname(input.audioPath).toLowerCase();
      if (!AUDIO_EXTENSIONS.has(extension)) throw new Error('Choose a WAV, FLAC, MP3, M4A, or OGG recording');
      const source = await stat(input.audioPath).catch(() => {
        throw new Error('The selected voice recording could not be found');
      });
      if (!source.isFile()) throw new Error('Choose an audio file for the voice recording');
      if (source.size > 100 * 1024 * 1024) throw new Error('Voice recordings must be smaller than 100 MB');

      const entries = await this.readEntries();
      const existing = input.id ? entries.find((entry) => entry.id === input.id) : undefined;
      if (input.id && !existing) throw new Error('Saved voice was not found');
      const id = existing?.id ?? randomUUID();
      const audioFile =
        existing && this.toPublic(existing).audioPath === input.audioPath
          ? existing.audioFile
          : `${randomUUID()}${extension}`;
      const copied = audioFile !== existing?.audioFile;
      await mkdir(this.folder, { recursive: true });
      if (copied) await copyFile(input.audioPath, join(this.folder, audioFile));
      const now = new Date().toISOString();
      const entry: StoredVoiceVariant = {
        id,
        name,
        audioFile,
        referenceText,
        speed: input.speed,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      try {
        await this.writeEntries([...entries.filter((item) => item.id !== id), entry]);
      } catch (error) {
        if (copied) await rm(join(this.folder, audioFile), { force: true }).catch(() => undefined);
        throw error;
      }
      return this.toPublic(entry);
    });
  }

  remove(id: string): Promise<void> {
    return this.enqueue(async () => {
      const entries = await this.readEntries();
      const entry = entries.find((item) => item.id === id);
      if (!entry) throw new Error('Saved voice was not found');
      await this.writeEntries(entries.filter((item) => item.id !== id));
      await rm(join(this.folder, entry.audioFile), { force: true }).catch(() => undefined);
    });
  }

  pruneUnusedAudio(audioPath: string): Promise<void> {
    return this.enqueue(async () => {
      const fileName = basename(audioPath);
      if (join(this.folder, fileName) !== audioPath || !/^[0-9a-f-]{36}\.(wav|flac|mp3|m4a|ogg)$/i.test(fileName))
        return;
      if ((await this.readEntries()).some((entry) => entry.audioFile === fileName)) return;
      await rm(audioPath, { force: true }).catch(() => undefined);
    });
  }

  private toPublic(entry: StoredVoiceVariant): VoiceVariant {
    const { audioFile, ...other } = entry;
    return { ...other, audioPath: join(this.folder, audioFile) };
  }

  private async readEntries(): Promise<StoredVoiceVariant[]> {
    let raw: string;
    try {
      raw = await readFile(this.manifest, 'utf-8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error('Saved voice list is invalid');
    return parsed.map((entry: unknown) => {
      if (!entry || typeof entry !== 'object') throw new Error('Saved voice list is invalid');
      const voice = entry as StoredVoiceVariant;
      if (
        typeof voice.id !== 'string' ||
        typeof voice.name !== 'string' ||
        typeof voice.referenceText !== 'string' ||
        typeof voice.audioFile !== 'string' ||
        !/^[0-9a-f-]{36}\.(wav|flac|mp3|m4a|ogg)$/i.test(voice.audioFile) ||
        typeof voice.speed !== 'number' ||
        typeof voice.createdAt !== 'string' ||
        typeof voice.updatedAt !== 'string'
      )
        throw new Error('Saved voice list is invalid');
      return voice;
    });
  }

  private async writeEntries(entries: StoredVoiceVariant[]): Promise<void> {
    await mkdir(this.folder, { recursive: true });
    const temporary = join(this.folder, `${randomUUID()}.tmp`);
    try {
      await writeFile(temporary, JSON.stringify(entries, null, 2), 'utf-8');
      await rename(temporary, this.manifest);
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => undefined);
    return next;
  }
}
