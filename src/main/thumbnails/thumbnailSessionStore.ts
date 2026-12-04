import { app, safeStorage } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import initSqlJs, { type Database } from 'sql.js';
import type { ThumbnailCredentialsStatus, ThumbnailProject } from '../../shared/types';

const requireFromModule = createRequire(import.meta.url);

export class ThumbnailSessionStore {
  private database?: Database;
  private readonly filePath = join(app.getPath('userData'), 'thumbnail-session.sqlite');
  private saveQueue: Promise<void> = Promise.resolve();

  async initialize(): Promise<void> {
    const SQL = await initSqlJs({
      locateFile: (file) => requireFromModule.resolve(`sql.js/dist/${file}`),
    });
    let data: Uint8Array | undefined;
    try {
      data = new Uint8Array(await readFile(this.filePath));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    this.database = new SQL.Database(data);
    this.database.run(`
      CREATE TABLE IF NOT EXISTS thumbnail_projects (
        id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS thumbnail_secrets (
        name TEXT PRIMARY KEY,
        value BLOB NOT NULL
      );
    `);
    await this.persist();
  }

  list(): ThumbnailProject[] {
    const database = this.getDatabase();
    const result = database.exec('SELECT payload FROM thumbnail_projects ORDER BY updated_at DESC')[0];
    if (!result) return [];
    return result.values.map(([payload]) => JSON.parse(String(payload)) as ThumbnailProject);
  }

  get(id: string): ThumbnailProject | undefined {
    const statement = this.getDatabase().prepare('SELECT payload FROM thumbnail_projects WHERE id = ?');
    try {
      if (!statement.step()) return undefined;
      return JSON.parse(String(statement.get()[0])) as ThumbnailProject;
    } finally {
      statement.free();
    }
  }

  async save(project: ThumbnailProject): Promise<ThumbnailProject> {
    const now = new Date().toISOString();
    const saved = { ...project, updatedAt: now, createdAt: project.createdAt || now };
    this.getDatabase().run(
      'INSERT INTO thumbnail_projects (id, updated_at, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, payload = excluded.payload',
      [saved.id, saved.updatedAt, JSON.stringify(saved)]
    );
    await this.persist();
    return saved;
  }

  async create(): Promise<ThumbnailProject> {
    const now = new Date().toISOString();
    return this.save({
      id: randomUUID(),
      name: 'Untitled thumbnail',
      width: 1280,
      height: 720,
      script: '',
      titleProvider: 'local',
      titles: [],
      layers: [
        {
          id: randomUUID(),
          kind: 'background',
          name: 'Sunset landscape',
          visible: true,
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          rotation: 0,
        },
        {
          id: randomUUID(),
          kind: 'text',
          name: 'Headline',
          visible: true,
          x: 8,
          y: 14,
          width: 54,
          height: 34,
          rotation: 0,
          text: 'MAKE IT\nMEMORABLE',
          color: '#ffffff',
        },
        {
          id: randomUUID(),
          kind: 'arrow',
          name: 'Arrow',
          visible: true,
          x: 58,
          y: 20,
          width: 22,
          height: 22,
          rotation: 12,
          color: '#ff664f',
        },
      ],
      createdAt: now,
      updatedAt: now,
    });
  }

  async remove(id: string): Promise<void> {
    this.getDatabase().run('DELETE FROM thumbnail_projects WHERE id = ?', [id]);
    await this.persist();
  }

  credentialsStatus(): ThumbnailCredentialsStatus {
    const statement = this.getDatabase().prepare(
      "SELECT name FROM thumbnail_secrets WHERE name IN ('openai-api-key', 'huggingface-token')"
    );
    try {
      const names = new Set<string>();
      while (statement.step()) names.add(String(statement.get()[0]));
      return { hasOpenAiKey: names.has('openai-api-key'), hasHuggingFaceToken: names.has('huggingface-token') };
    } finally {
      statement.free();
    }
  }

  async saveOpenAiKey(apiKey: string): Promise<ThumbnailCredentialsStatus> {
    const trimmed = apiKey.trim();
    if (!trimmed) throw new Error('Enter an OpenAI API key before saving.');
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('Secure credential storage is unavailable on this device.');
    const encrypted = safeStorage.encryptString(trimmed);
    this.getDatabase().run(
      "INSERT INTO thumbnail_secrets (name, value) VALUES ('openai-api-key', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
      [new Uint8Array(encrypted)]
    );
    await this.persist();
    return this.credentialsStatus();
  }

  getOpenAiKey(): string | undefined {
    const statement = this.getDatabase().prepare("SELECT value FROM thumbnail_secrets WHERE name = 'openai-api-key'");
    try {
      if (!statement.step()) return undefined;
      const value = statement.get()[0];
      if (!(value instanceof Uint8Array)) return undefined;
      return safeStorage.decryptString(Buffer.from(value));
    } finally {
      statement.free();
    }
  }

  async saveHuggingFaceToken(token: string): Promise<ThumbnailCredentialsStatus> {
    const trimmed = token.trim();
    if (!trimmed) throw new Error('Enter a Hugging Face access token before saving.');
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('Secure credential storage is unavailable on this device.');
    const encrypted = safeStorage.encryptString(trimmed);
    this.getDatabase().run(
      "INSERT INTO thumbnail_secrets (name, value) VALUES ('huggingface-token', ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value",
      [new Uint8Array(encrypted)]
    );
    await this.persist();
    return this.credentialsStatus();
  }

  getHuggingFaceToken(): string | undefined {
    const statement = this.getDatabase().prepare(
      "SELECT value FROM thumbnail_secrets WHERE name = 'huggingface-token'"
    );
    try {
      if (!statement.step()) return undefined;
      const value = statement.get()[0];
      if (!(value instanceof Uint8Array)) return undefined;
      return safeStorage.decryptString(Buffer.from(value));
    } finally {
      statement.free();
    }
  }

  private getDatabase(): Database {
    if (!this.database) throw new Error('Thumbnail session store has not initialized.');
    return this.database;
  }

  private async persist(): Promise<void> {
    const snapshot = this.getDatabase().export();
    const write = async (): Promise<void> => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tempPath = `${this.filePath}.${randomUUID()}.tmp`;
      await writeFile(tempPath, snapshot);
      await rename(tempPath, this.filePath);
    };
    const queued = this.saveQueue.then(write, write);
    this.saveQueue = queued.catch(() => undefined);
    return queued;
  }
}
