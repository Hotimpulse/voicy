import { app } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { AppConfig } from '../../shared/types';
import {
  faceSwapModels,
  type FaceSwapModel,
  type FaceSwapRequest,
  type FaceSwapResult,
  type FaceSwapSettings,
  type FaceSwapStatus,
} from '../../shared/faceSwap';
import { ProcessError, ProcessRunner } from '../jobs/processRunner';
import { modelRepositoryManifest } from '../models/modelRepositorySelection';

interface Context {
  id: string;
  signal: AbortSignal;
  update: (status: string, progress?: number) => void;
}
interface Event {
  type: string;
  message?: string;
  error?: string;
  result?: FaceSwapResult;
  status?: Omit<FaceSwapStatus, 'settings'>;
}

export class FaceSwapService {
  private busy = false;
  constructor(
    private readonly userDataPath = app.getPath('userData'),
    private readonly processes = new ProcessRunner()
  ) {}

  async getSettings(): Promise<FaceSwapSettings> {
    const defaults: FaceSwapSettings = {
      root: 'G:\\COMFY_MODELS',
      outputDirectory: 'G:\\COMFY_MODELS\\Outputs\\voicy\\face-swap',
      pythonPath: 'python',
    };
    try {
      const saved = JSON.parse(await readFile(join(this.userDataPath, 'face-swap.json'), 'utf8'));
      return validateSettings({
        ...defaults,
        root: saved.root ?? defaults.root,
        outputDirectory: saved.outputDirectory ?? defaults.outputDirectory,
        pythonPath: saved.pythonPath ?? defaults.pythonPath,
      });
    } catch {
      return defaults;
    }
  }

  async saveSettings(value: unknown): Promise<FaceSwapSettings> {
    if (this.busy) throw new Error('Wait for the current face swap job before changing setup.');
    const settings = validateSettings(value);
    await mkdir(this.userDataPath, { recursive: true });
    await writeFile(join(this.userDataPath, 'face-swap.json'), JSON.stringify(settings, null, 2), 'utf8');
    return settings;
  }

  async getStatus(config: AppConfig): Promise<FaceSwapStatus> {
    const settings = await this.getSettings();
    const events = await this.run(['status', '--root', settings.root], settings, config);
    const status = events.find((event) => event.status)?.status;
    if (!status) throw new Error('FaceFusion returned no status. Check the Python path in Setup.');
    return { ...status, settings };
  }

  async install(model: FaceSwapModel, config: AppConfig, context: Context): Promise<void> {
    if (!faceSwapModels.some((item) => item.id === model)) throw new Error('Unsupported face swap model.');
    await this.exclusive(async () => {
      const settings = await this.getSettings();
      await this.run(['install', '--root', settings.root, '--model', model], settings, config, context);
    });
  }

  async generate(request: FaceSwapRequest, config: AppConfig, context: Context): Promise<FaceSwapResult> {
    return this.exclusive(async () => {
      const settings = await this.getSettings();
      for (const path of [request.sourcePath, request.targetPath]) {
        if (!isAbsolute(path) || !existsSync(path)) throw new Error('Choose an existing portrait and video.');
      }
      const requestDirectory = join(this.userDataPath, 'face-swap-jobs', context.id);
      await mkdir(requestDirectory, { recursive: true });
      try {
        const requestPath = join(requestDirectory, 'request.json');
        await writeFile(requestPath, JSON.stringify(request), 'utf8');
        const events = await this.run(
          [
            'generate',
            '--root',
            settings.root,
            '--request',
            requestPath,
            '--output',
            settings.outputDirectory,
            '--job-id',
            context.id,
          ],
          settings,
          config,
          context
        );
        const result = events.find((event) => event.result)?.result;
        if (!result || !existsSync(result.outputPath)) throw new Error('No face swap video was produced.');
        return result;
      } catch (error) {
        // The entire Python process tree is killed on cancellation; its finally blocks cannot run.
        const { readdir } = await import('node:fs/promises');
        const outputNames = await readdir(settings.outputDirectory).catch(() => [] as string[]);
        await Promise.all(
          outputNames
            .filter((name) => name.endsWith(`-${context.id}.mp4`) || name.endsWith(`-${context.id}.json`))
            .map((name) => rm(join(settings.outputDirectory, name), { force: true }))
        );
        throw error;
      } finally {
        await rm(requestDirectory, { recursive: true, force: true });
        await rm(join(settings.root, 'facefusion', 'temp', context.id), { recursive: true, force: true });
      }
    });
  }

  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('A face swap job is already running. Wait or cancel it first.');
    this.busy = true;
    try {
      return await work();
    } finally {
      this.busy = false;
    }
  }

  private async run(
    args: string[],
    settings: FaceSwapSettings,
    config: AppConfig,
    context?: Context
  ): Promise<Event[]> {
    const script = app.isPackaged
      ? join(process.resourcesPath, 'face_swap_cli.py')
      : resolve('resources/face_swap_cli.py');
    const events: Event[] = [];
    let buffer = '';
    let diagnostic = '';
    const consume = (chunk: string): void => {
      buffer += chunk;
      const lines = buffer.split(/[\r\n]/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (line.startsWith('VOICY_JSON:')) {
          try {
            const event = JSON.parse(line.slice(11)) as Event;
            events.push(event);
            if (event.message) context?.update(event.message);
          } catch {
            /* Plain logs are reported through the process diagnostic. */
          }
        } else if (line.trim()) {
          diagnostic = line.slice(-500);
          // tqdm reports percent for extraction, inference and encoding separately.
          if (/processing|extracting|merging|downloading/i.test(line)) context?.update(line.trim().slice(-200));
        }
      }
      buffer = buffer.slice(-32768);
    };
    const ffmpegDirectory = config.videoSubtitles.ffmpegPath.trim() ? dirname(config.videoSubtitles.ffmpegPath) : '';
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PYTHONIOENCODING: 'utf-8',
      PYTHONUNBUFFERED: '1',
      VOICY_MODEL_REPOSITORIES_FILE: modelRepositoryManifest(),
    };
    if (ffmpegDirectory)
      env.PATH = `${ffmpegDirectory}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`;
    try {
      await this.processes.run({
        command: settings.pythonPath,
        args: ['-u', script, ...args],
        category: 'face swap',
        jobId: context?.id,
        signal: context?.signal,
        timeoutMs: context ? undefined : 90000,
        env,
        onStdout: consume,
        onStderr: (chunk) => {
          diagnostic = `${diagnostic}${chunk}`.slice(-3000);
          const line = chunk
            .split(/[\r\n]/)
            .filter(Boolean)
            .pop();
          if (line && /processing|extracting|merging|downloading/i.test(line)) context?.update(line.trim().slice(-200));
        },
      });
      consume('\n');
      return events;
    } catch (error) {
      consume('\n');
      if (context?.signal.aborted) throw new Error('Face swap cancelled.');
      const message = [...events].reverse().find((event) => event.type === 'error')?.error;
      throw new Error(
        message || (error instanceof ProcessError ? error.diagnostic || diagnostic || error.message : String(error))
      );
    }
  }
}

export function validateSettings(value: unknown): FaceSwapSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid face swap setup.');
  const settings = value as Record<string, unknown>;
  for (const key of ['root', 'outputDirectory', 'pythonPath']) {
    if (typeof settings[key] !== 'string' || !settings[key].trim() || settings[key].includes('\0'))
      throw new Error(`Enter a valid ${key}.`);
  }
  if (!isAbsolute(String(settings.root)) || !isAbsolute(String(settings.outputDirectory)))
    throw new Error('Use absolute paths for model storage and video output.');
  return {
    root: String(settings.root).trim(),
    outputDirectory: String(settings.outputDirectory).trim(),
    pythonPath: String(settings.pythonPath).trim(),
  };
}
