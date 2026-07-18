import { app } from "electron";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { copyFile, mkdir, open, readFile, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isSupportedAccelerator } from "../../shared/accelerators";
import { defaultConfig } from "../../shared/defaultConfig";
import type { AppConfig, AppConfigPatch } from "../../shared/types";

const LEGACY_DEFAULT_HOTKEY = "CommandOrControl+Alt+D";

export class ConfigStore extends EventEmitter {
  private config: AppConfig = structuredClone(defaultConfig);
  private readonly filePath = join(app.getPath("userData"), "config.json");
  private writeQueue: Promise<void> = Promise.resolve();

  async load(): Promise<AppConfig> {
    try {
      const raw = await readFile(this.filePath, "utf-8");
      const parsed = parsePersistedConfig(raw);
      this.config = migrateConfig(mergeConfig(defaultConfig, parsed), parsed);
      validateConfig(this.config);
      if (this.config.schemaVersion !== parsed.schemaVersion) await this.persist();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        await this.backUpUnreadableConfig().catch(() => undefined);
      }
      this.config = structuredClone(defaultConfig);
      await this.persist();
    }
    return this.get();
  }

  get(): AppConfig {
    return structuredClone(this.config);
  }

  async patch(patch: AppConfigPatch): Promise<AppConfig> {
    const next = applyPatch(this.config, patch);
    validateConfig(next);
    this.config = next;
    await this.persist();
    const snapshot = this.get();
    this.emit("change", snapshot);
    return snapshot;
  }

  onDidChange(listener: (config: AppConfig) => void): void {
    this.on("change", listener);
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.config, null, 2);
    const write = async (): Promise<void> => {
      await mkdir(dirname(this.filePath), { recursive: true });
      const tempPath = `${this.filePath}.${randomUUID()}.tmp`;
      const handle = await open(tempPath, "wx");
      try {
        await handle.writeFile(snapshot, "utf-8");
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
    const backup = `${this.filePath}.invalid-${new Date().toISOString().replace(/[:.]/g, "-")}.bak`;
    await copyFile(this.filePath, backup);
  }
}

function applyPatch(config: AppConfig, patch: AppConfigPatch): AppConfig {
  if (patch.key === "activationMode" || patch.key === "hotkey") {
    return { ...config, [patch.key]: patch.value };
  }
  return { ...config, [patch.key]: { ...config[patch.key], ...patch.value } } as AppConfig;
}

function parsePersistedConfig(raw: string): Partial<AppConfig> {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Configuration must be an object");
  return parsed as Partial<AppConfig>;
}

function validateConfig(config: AppConfig): void {
  if (!isSupportedAccelerator(config.hotkey)) throw new Error(`Unsupported hotkey: ${config.hotkey}`);
  if (config.activationMode !== "toggle" && config.activationMode !== "pushToTalk") throw new Error("Invalid activation mode");
  if (config.output.mode !== "transcribe" && config.output.mode !== "translateEnglish") throw new Error("Invalid output mode");
  for (const [name, value] of [
    ["threads", config.local.threads],
    ["subtitle chunk minutes", config.videoSubtitles.chunkMinutes],
    ["rough-cut chunk minutes", config.roughCut.chunkMinutes],
    ["chat TTS max characters", config.chatTts.maxCharacters]
  ] as const) {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`Invalid ${name}`);
  }
}

function mergeConfig(base: AppConfig, partial: Partial<AppConfig>): AppConfig {
  const rawOutputMode = (partial.output as { mode?: string } | undefined)?.mode;
  return {
    schemaVersion: partial.schemaVersion ?? base.schemaVersion,
    activationMode: partial.activationMode ?? base.activationMode,
    hotkey: partial.hotkey ?? base.hotkey,
    summaries: { ...base.summaries, ...partial.summaries },
    output: { mode: rawOutputMode === "transcribe" || rawOutputMode === "translateEnglish" ? rawOutputMode : base.output.mode },
    local: { ...base.local, ...partial.local },
    videoSubtitles: { ...base.videoSubtitles, ...partial.videoSubtitles },
    roughCut: { ...base.roughCut, ...partial.roughCut },
    musicLoop: { ...base.musicLoop, ...partial.musicLoop },
    chatTts: { ...base.chatTts, ...partial.chatTts },
    audio: { ...base.audio, ...partial.audio },
    overlay: { ...base.overlay, ...partial.overlay }
  };
}

function migrateConfig(config: AppConfig, raw: Partial<AppConfig>): AppConfig {
  let next = { ...config, schemaVersion: defaultConfig.schemaVersion };
  if (!raw.schemaVersion && raw.local?.language === "en") next = { ...next, local: { ...next.local, language: "auto" } };
  if ((raw.schemaVersion ?? 0) < 9 && config.hotkey === LEGACY_DEFAULT_HOTKEY) next = { ...next, hotkey: defaultConfig.hotkey };
  return next;
}
