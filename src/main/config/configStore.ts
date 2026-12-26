import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isSupportedAccelerator } from '../../shared/accelerators';
import { defaultConfig } from '../../shared/defaultConfig';
import type { AppConfig, AppConfigPatch, DictationControls } from '../../shared/types';

const LEGACY_DEFAULT_HOTKEY = 'CommandOrControl+Alt+D';

export class ConfigStore extends EventEmitter {
  private config: AppConfig = structuredClone(defaultConfig);
  private readonly filePath = join(app.getPath('userData'), 'config.json');
  private writeQueue: Promise<void> = Promise.resolve();
  private legacyChatTtsRelayToken?: string;
  private needsSecretSanitization = false;

  async load(): Promise<AppConfig> {
    try {
      const raw = await readFile(this.filePath, 'utf-8');
      const parsed = parsePersistedConfig(raw);
      this.legacyChatTtsRelayToken = readLegacyChatTtsRelayToken(parsed);
      this.needsSecretSanitization = hasLegacyChatTtsRelayToken(parsed);
      this.config = migrateConfig(mergeConfig(defaultConfig, parsed), parsed);
      validateConfig(this.config);
      if (this.config.schemaVersion !== parsed.schemaVersion && !this.needsSecretSanitization) await this.persist();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        await this.backUpUnreadableConfig().catch(() => undefined);
      }
      this.legacyChatTtsRelayToken = undefined;
      this.needsSecretSanitization = false;
      this.config = structuredClone(defaultConfig);
      await this.persist();
    }
    return this.get();
  }

  get(): AppConfig {
    return structuredClone(this.config);
  }

  takeLegacyChatTtsRelayToken(): string | undefined {
    const token = this.legacyChatTtsRelayToken;
    this.legacyChatTtsRelayToken = undefined;
    return token;
  }

  async removeLegacySecrets(): Promise<void> {
    if (!this.needsSecretSanitization) return;
    await this.persist();
    this.needsSecretSanitization = false;
  }

  async patch(patch: AppConfigPatch): Promise<AppConfig> {
    const previous = this.config;
    const next = applyPatch(previous, patch);
    validateConfig(next);
    this.config = next;
    // Mute must take effect before any queued disk writes, even if persistence fails.
    if (previous.audio.muted !== next.audio.muted || previous.activationMode !== next.activationMode) {
      this.emit('dictation-controls', { muted: next.audio.muted, activationMode: next.activationMode });
    }
    await this.persist();
    const snapshot = this.get();
    this.emit('change', snapshot);
    return snapshot;
  }

  onDictationControls(listener: (controls: DictationControls) => void): () => void {
    this.on('dictation-controls', listener);
    return () => this.off('dictation-controls', listener);
  }

  onDidChange(listener: (config: AppConfig) => void): void {
    this.on('change', listener);
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.config, null, 2);
    const write = async (): Promise<void> => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tempPath = `${this.filePath}.${randomUUID()}.tmp`;
      const handle = await open(tempPath, 'wx');
      try {
        await handle.writeFile(snapshot, 'utf-8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      try {
        await rename(tempPath, this.filePath);
      } catch (error) {
        await unlink(tempPath).catch(() => undefined);
        throw error;
      }
    };
    const queued = this.writeQueue.then(write, write);
    this.writeQueue = queued.catch(() => undefined);
    return queued;
  }

  private async backUpUnreadableConfig(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, 'utf-8');
    } catch {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Do not duplicate an unreadable file that may contain a plaintext secret.
      return;
    }
    if (!isRecord(parsed)) return;
    const chatTts = isRecord(parsed.chatTts) ? parsed.chatTts : undefined;
    const { relayToken: _legacyRelayToken, ...safeChatTts } = chatTts ?? {};
    const backup = `${this.filePath}.invalid-${new Date().toISOString().replace(/[:.]/g, '-')}.bak`;
    await writeFile(
      backup,
      JSON.stringify({ ...parsed, ...(chatTts ? { chatTts: safeChatTts } : {}) }, null, 2),
      'utf-8'
    );
  }
}

function applyPatch(config: AppConfig, patch: AppConfigPatch): AppConfig {
  if (patch.key === 'activationMode' || patch.key === 'hotkey') {
    return { ...config, [patch.key]: patch.value };
  }
  return { ...config, [patch.key]: { ...config[patch.key], ...patch.value } } as AppConfig;
}

function parsePersistedConfig(raw: string): Partial<AppConfig> {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new Error('Configuration must be an object');
  return parsed as Partial<AppConfig>;
}

function validateConfig(config: AppConfig): void {
  if (!isSupportedAccelerator(config.hotkey)) throw new Error(`Unsupported hotkey: ${config.hotkey}`);
  if (config.activationMode !== 'toggle' && config.activationMode !== 'pushToTalk')
    throw new Error('Invalid activation mode');
  if (config.output.mode !== 'transcribe' && config.output.mode !== 'translateEnglish')
    throw new Error('Invalid output mode');
  if (config.chatTts.engine !== 'f5' && config.chatTts.engine !== 'qwen-custom')
    throw new Error('Invalid Chat TTS engine');
  for (const [name, value] of [
    ['threads', config.local.threads],
    ['live partial interval', config.local.partialIntervalMs],
    ['subtitle chunk minutes', config.videoSubtitles.chunkMinutes],
    ['rough-cut chunk minutes', config.roughCut.chunkMinutes],
    ['chat TTS max characters', config.chatTts.maxCharacters],
  ] as const) {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`Invalid ${name}`);
  }
  if (config.local.partialIntervalMs < 200 || config.local.partialIntervalMs > 2_000) {
    throw new Error('Live partial interval must be between 200 and 2000 ms');
  }
  for (const value of [config.downloader.preferredVideoHeight, config.downloader.preferredAudioBitrate]) {
    if (!Number.isInteger(value) || value < 0 || value > 10000) throw new Error('Invalid downloader quality');
  }
  if (typeof config.downloader.outputDirectory !== 'string' || typeof config.downloader.ytDlpPath !== 'string')
    throw new Error('Invalid downloader path');
}

function mergeConfig(base: AppConfig, partial: Partial<AppConfig>): AppConfig {
  const rawOutputMode = (partial.output as { mode?: string } | undefined)?.mode;
  const rawChatTts = getLegacyChatTtsRecord(partial) ?? {};
  const { relayToken: _legacyRelayToken, ...safeChatTts } = rawChatTts;
  return {
    schemaVersion: partial.schemaVersion ?? base.schemaVersion,
    activationMode: partial.activationMode ?? base.activationMode,
    hotkey: partial.hotkey ?? base.hotkey,
    summaries: { ...base.summaries, ...partial.summaries },
    output: {
      mode: rawOutputMode === 'transcribe' || rawOutputMode === 'translateEnglish' ? rawOutputMode : base.output.mode,
    },
    local: { ...base.local, ...partial.local },
    videoSubtitles: { ...base.videoSubtitles, ...partial.videoSubtitles },
    roughCut: { ...base.roughCut, ...partial.roughCut },
    musicLoop: { ...base.musicLoop, ...partial.musicLoop },
    downloader: { ...base.downloader, ...partial.downloader },
    chatTts: { ...base.chatTts, ...safeChatTts },
    audio: { ...base.audio, ...partial.audio },
    overlay: { ...base.overlay, ...partial.overlay },
  };
}

function hasLegacyChatTtsRelayToken(partial: Partial<AppConfig>): boolean {
  const chatTts = getLegacyChatTtsRecord(partial);
  return Boolean(chatTts && Object.prototype.hasOwnProperty.call(chatTts, 'relayToken'));
}

function readLegacyChatTtsRelayToken(partial: Partial<AppConfig>): string | undefined {
  const chatTts = getLegacyChatTtsRecord(partial);
  if (!chatTts) return undefined;
  const value = chatTts.relayToken;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function getLegacyChatTtsRecord(partial: Partial<AppConfig>): Record<string, unknown> | undefined {
  return isRecord(partial.chatTts as unknown) ? (partial.chatTts as unknown as Record<string, unknown>) : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function migrateConfig(config: AppConfig, raw: Partial<AppConfig>): AppConfig {
  let next = { ...config, schemaVersion: defaultConfig.schemaVersion };
  if (!raw.schemaVersion && raw.local?.language === 'en')
    next = { ...next, local: { ...next.local, language: 'auto' } };
  if ((raw.schemaVersion ?? 0) < 9 && config.hotkey === LEGACY_DEFAULT_HOTKEY)
    next = { ...next, hotkey: defaultConfig.hotkey };
  return next;
}
