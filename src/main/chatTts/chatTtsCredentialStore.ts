import { app, safeStorage } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ChatTtsCredentialsStatus } from '../../shared/types';

export class ChatTtsCredentialStore {
  private readonly filePath = join(app.getPath('userData'), 'chat-tts-relay-token.bin');
  private relayToken?: string;

  async initialize(legacyRelayToken?: string): Promise<void> {
    try {
      const encrypted = await readFile(this.filePath);
      if (!safeStorage.isEncryptionAvailable())
        throw new Error('Secure credential storage is unavailable on this device.');
      this.relayToken = safeStorage.decryptString(encrypted).trim() || undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('Could not load the saved chat relay token', error);
      }
    }

    if (!this.relayToken && legacyRelayToken?.trim()) {
      // Keep the migrated token in memory even if OS-backed encryption is not
      // available. It will not be written back to the plaintext config file.
      this.relayToken = legacyRelayToken.trim();
      try {
        await this.persist();
      } catch (error) {
        console.warn('Could not migrate the chat relay token to secure storage', error);
      }
    }
  }

  getRelayToken(): string | undefined {
    return this.relayToken;
  }

  getStatus(): ChatTtsCredentialsStatus {
    return { hasRelayToken: Boolean(this.relayToken) };
  }

  async setRelayToken(value: string): Promise<ChatTtsCredentialsStatus> {
    const token = value.trim();
    if (!token) {
      this.relayToken = undefined;
      await unlink(this.filePath).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      });
      return this.getStatus();
    }
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('Secure credential storage is unavailable on this device.');
    this.relayToken = token;
    await this.persist();
    return this.getStatus();
  }

  private async persist(): Promise<void> {
    if (!this.relayToken) return;
    if (!safeStorage.isEncryptionAvailable())
      throw new Error('Secure credential storage is unavailable on this device.');
    await mkdir(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      await writeFile(tempPath, safeStorage.encryptString(this.relayToken), { flag: 'wx' });
      await rename(tempPath, this.filePath);
    } catch (error) {
      await unlink(tempPath).catch(() => undefined);
      throw error;
    }
  }
}
