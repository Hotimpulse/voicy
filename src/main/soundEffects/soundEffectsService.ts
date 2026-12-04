import { app } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { AppConfig } from '../../shared/types';
import {
  buildBatchArgs,
  buildGenerateArgs,
  describeSoundEffectsFailure,
  findSoundEffectsModel,
  parseSoundEffectsLine,
  splitStreamLines,
  type SoundEffectsBatchRequest,
  type SoundEffectsEvent,
  type SoundEffectsModelId,
  type SoundEffectsRequest,
  type SoundEffectsRunResult,
  type SoundEffectsSettings,
  type SoundEffectsStatus,
} from '../../shared/soundEffects';
import { ProcessError, ProcessRunner } from '../jobs/processRunner';
import { modelRepositoryManifest } from '../models/modelRepositorySelection';

export interface SoundEffectsJobContext {
  signal: AbortSignal;
  update: (status: string, progress?: number) => void;
}

const SETTINGS_FILE = 'sound-effects.json';

/**
 * Runs `resources/sound_effects_cli.py` (the same headless entry the command line uses) and turns its
 * `VOICY_JSON:` lines into job progress. Cancelling a job kills the CLI's process tree, which frees the GPU.
 */
export class SoundEffectsService {
  private readonly processes = new ProcessRunner();

  constructor(private readonly userDataPath = app.getPath('userData')) {}

  async getSettings(): Promise<SoundEffectsSettings> {
    const defaults = defaultSoundEffectsSettings(this.userDataPath);
    try {
      const stored = JSON.parse(
        await readFile(join(this.userDataPath, SETTINGS_FILE), 'utf-8')
      ) as Partial<SoundEffectsSettings>;
      return {
        root: typeof stored.root === 'string' && stored.root.trim() ? stored.root.trim() : defaults.root,
        outputDirectory:
          typeof stored.outputDirectory === 'string' && stored.outputDirectory.trim()
            ? stored.outputDirectory.trim()
            : defaults.outputDirectory,
      };
    } catch {
      return defaults;
    }
  }

  async saveSettings(patch: Partial<SoundEffectsSettings>): Promise<SoundEffectsSettings> {
    const current = await this.getSettings();
    const next: SoundEffectsSettings = {
      root: typeof patch.root === 'string' && patch.root.trim() ? patch.root.trim() : current.root,
      outputDirectory:
        typeof patch.outputDirectory === 'string' && patch.outputDirectory.trim()
          ? patch.outputDirectory.trim()
          : current.outputDirectory,
    };
    await mkdir(this.userDataPath, { recursive: true });
    await writeFile(join(this.userDataPath, SETTINGS_FILE), `${JSON.stringify(next, null, 2)}\n`, 'utf-8');
    return next;
  }

  async getStatus(config: AppConfig): Promise<SoundEffectsStatus> {
    const settings = await this.getSettings();
    const pythonPath = resolveBasePython(config);
    const events = await this.runCli(['status', '--root', settings.root], config);
    const result = events.find((event) => event.type === 'result') as { status?: SoundEffectsStatus } | undefined;
    if (!result?.status || !Array.isArray(result.status.models)) {
      throw new Error('The sound effects engine returned no model status. Refresh status to try again.');
    }
    return {
      root: settings.root,
      outputDirectory: settings.outputDirectory,
      pythonPath,
      models: result.status.models,
    };
  }

  async install(model: SoundEffectsModelId, config: AppConfig, context: SoundEffectsJobContext): Promise<void> {
    const settings = await this.getSettings();
    const title = findSoundEffectsModel(model).title;
    const status = await this.getStatus(config);
    const installed = status.models.find((item) => item.id === model)?.environmentInstalled;
    if (!installed) {
      context.update(`Installing ${title}`, 1);
      await this.runCli(
        ['install', '--root', settings.root, '--model', model, '--python', resolveBasePython(config)],
        config,
        context,
        model
      );
    }
    const offset = installed ? 0 : 50;
    context.update(`Downloading ${title} weights`, offset);
    await this.runCli(['download', '--root', settings.root, '--model', model], config, context, model, offset);
  }

  async generate(
    request: SoundEffectsRequest,
    config: AppConfig,
    context: SoundEffectsJobContext
  ): Promise<SoundEffectsRunResult> {
    const settings = await this.getSettings();
    await mkdir(settings.outputDirectory, { recursive: true });
    const events = await this.runCli(buildGenerateArgs(request, settings), config, context, request.model);
    return summarize(events, join(settings.outputDirectory, request.model));
  }

  async batch(
    request: SoundEffectsBatchRequest,
    config: AppConfig,
    context: SoundEffectsJobContext
  ): Promise<SoundEffectsRunResult> {
    const settings = await this.getSettings();
    if (!existsSync(request.listPath)) throw new Error(`The sound list does not exist: ${request.listPath}`);
    await mkdir(settings.outputDirectory, { recursive: true });
    const events = await this.runCli(buildBatchArgs(request, settings), config, context, request.models[0]);
    return summarize(events, settings.outputDirectory);
  }

  private async runCli(
    args: string[],
    config: AppConfig,
    context?: SoundEffectsJobContext,
    model?: SoundEffectsModelId,
    progressOffset = 0
  ): Promise<SoundEffectsEvent[]> {
    const script = soundEffectsCliPath();
    if (!existsSync(script)) throw new Error('The sound effects engine is missing from this Voicy build.');
    const events: SoundEffectsEvent[] = [];
    let buffer = '';
    const consume = (chunk: string): void => {
      const { lines, rest } = splitStreamLines(buffer, chunk);
      buffer = rest;
      for (const line of lines) {
        const event = parseSoundEffectsLine(line);
        if (!event) continue;
        if (event.type !== 'log') events.push(event);
        if (event.type === 'progress' && event.message && context) {
          const percent =
            typeof event.percent === 'number'
              ? Math.min(99, progressOffset + (event.percent * (100 - progressOffset)) / 100)
              : undefined;
          context.update(event.message, percent);
        }
      }
    };
    try {
      await this.processes.run({
        command: resolveBasePython(config),
        args: ['-u', script, ...args],
        category: 'sound effects',
        signal: context?.signal,
        env: {
          ...process.env,
          PYTHONIOENCODING: 'utf-8',
          PYTHONUNBUFFERED: '1',
          VOICY_MODEL_REPOSITORIES_FILE: modelRepositoryManifest(),
        },
        maxCaptureBytes: 256 * 1024,
        onStdout: consume,
      });
      consume('\n');
      return events;
    } catch (error) {
      consume('\n');
      if (context?.signal.aborted) throw new Error('Sound effects job cancelled');
      const failure = [...events].reverse().find((event) => event.type === 'error') as { error?: string } | undefined;
      const exitCode = error instanceof ProcessError ? error.exitCode : undefined;
      const detail =
        failure?.error ??
        (error instanceof ProcessError
          ? (error.diagnostic.split(/\r?\n/).at(-1) ?? '')
          : error instanceof Error
            ? error.message
            : '');
      throw new Error(describeSoundEffectsFailure(exitCode, detail ?? '', model));
    }
  }
}

export function defaultSoundEffectsSettings(userDataPath: string): SoundEffectsSettings {
  const sharedRoot = 'G:\\COMFY_MODELS\\models\\audio';
  const root =
    process.env.VOICY_SFX_ROOT ||
    (process.platform === 'win32' && existsSync('G:\\COMFY_MODELS')
      ? sharedRoot
      : join(userDataPath, 'sound-effects-models'));
  return { root, outputDirectory: join(app.getPath('music'), 'Voicy Sound Effects') };
}

export function soundEffectsCliPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'sound_effects_cli.py')
    : join(app.getAppPath(), 'resources', 'sound_effects_cli.py');
}

function resolveBasePython(config: AppConfig): string {
  const value = config.chatTts.pythonPath.trim();
  if (!value) return 'python';
  const resolved = isAbsolute(value) ? value : join(app.getAppPath(), value);
  return existsSync(resolved) ? resolved : 'python';
}

function summarize(events: SoundEffectsEvent[], outputDirectory: string): SoundEffectsRunResult {
  const outputs = events.flatMap((event) => (event.type === 'clip' ? [event.output] : []));
  const results = events.filter((event) => event.type === 'result') as Array<{ skipped?: unknown; watchdog?: unknown }>;
  const skipped = results.reduce((sum, result) => sum + (typeof result.skipped === 'number' ? result.skipped : 0), 0);
  const warnings = results.flatMap((result) =>
    typeof result.watchdog === 'string' && result.watchdog ? [result.watchdog] : []
  );
  return { outputs, skipped, outputDirectory, warnings };
}
