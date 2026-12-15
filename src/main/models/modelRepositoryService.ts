import { app } from 'electron';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { ProcessError, ProcessRunner } from '../jobs/processRunner';
import type { AppConfig } from '../../shared/types';
import type { ModelRepositoryLibrary } from '../../shared/modelRepositories';
import { WHISPER_MODELS } from '../../shared/whisperModels';
import catalog from '../../../resources/model-repositories.json';
import { modelRepositoryManifest } from './modelRepositorySelection';

export interface ModelRepositoryContext {
  id: string;
  signal: AbortSignal;
  update: (message: string, percent?: number) => void;
}
export class ModelRepositoryService {
  private busy = false;
  constructor(
    private readonly settings: {
      config: () => AppConfig;
      soundRoot: () => Promise<string>;
      faceRoot: () => Promise<string>;
      token: () => string | undefined;
      characterRoot?: () => Promise<string>;
    },
    private readonly processes = new ProcessRunner()
  ) {}

  list(): Promise<ModelRepositoryLibrary> {
    return this.run('list');
  }
  check(id: unknown, context: ModelRepositoryContext): Promise<ModelRepositoryLibrary> {
    if (id !== undefined) assertModelRepository(id);
    return this.exclusive(() => this.run('check', id as string | undefined, undefined, context));
  }
  update(id: unknown, revision: unknown, context: ModelRepositoryContext): Promise<ModelRepositoryLibrary> {
    assertModelRepository(id);
    if (typeof revision !== 'string' || !/^[0-9a-f]{40}$/.test(revision))
      throw new Error('Check the model source before updating.');
    return this.exclusive(() => this.run('update', id, revision, context));
  }
  rollback(id: unknown, context: ModelRepositoryContext): Promise<ModelRepositoryLibrary> {
    assertModelRepository(id);
    return this.exclusive(() => this.run('rollback', id, undefined, context));
  }
  private async exclusive(work: () => Promise<ModelRepositoryLibrary>): Promise<ModelRepositoryLibrary> {
    if (this.busy) throw new Error('Another model repository operation is running. Wait or cancel it first.');
    this.busy = true;
    try {
      return await work();
    } finally {
      this.busy = false;
    }
  }
  private async run(
    command: string,
    id?: string,
    revision?: string,
    context?: ModelRepositoryContext
  ): Promise<ModelRepositoryLibrary> {
    const config = this.settings.config();
    const directory = await mkdtemp(join(app.getPath('temp'), 'voicy-model-repositories-'));
    try {
      const requestPath = join(directory, 'request.json');
      const qwenCache = config.chatTts.qwenCachePath.trim() || join(app.getPath('userData'), 'qwen-model-cache');
      await writeFile(
        requestPath,
        JSON.stringify({
          manifest: modelRepositoryManifest(),
          root: 'G:\\COMFY_MODELS\\voicy-models',
          defaultHub:
            process.env.HF_HUB_CACHE || join(process.env.HF_HOME || join(homedir(), '.cache', 'huggingface'), 'hub'),
          qwenHub: join(qwenCache, 'hub'),
          soundRoot: await this.settings.soundRoot(),
          faceRoot: await this.settings.faceRoot(),
          characterRoot: await this.settings.characterRoot?.(),
          whisperRoot: join(app.getPath('userData'), 'models'),
          whisper: WHISPER_MODELS.map((model) => ({
            id: `whisper-${model.id}`,
            title: `Whisper · ${model.label}`,
            domain: 'Transcription',
            repository: 'ggerganov/whisper.cpp',
            cache: 'whisper',
            files: [`ggml-${model.id}.bin`],
            required: [`ggml-${model.id}.bin`],
          })),
        }),
        'utf8'
      );
      const script = app.isPackaged
        ? join(process.resourcesPath, 'model_repository_cli.py')
        : join(app.getAppPath(), 'resources', 'model_repository_cli.py');
      const configured = config.chatTts.pythonPath.trim() || 'python';
      const preferredPython =
        isAbsolute(configured) || !/[\\/]/.test(configured) ? configured : join(app.getAppPath(), configured);
      const python = /[\\/]/.test(preferredPython) && !existsSync(preferredPython) ? 'python' : preferredPython;
      let buffer = '';
      let library: ModelRepositoryLibrary | undefined;
      let failure = '';
      const consume = (chunk: string) => {
        buffer += chunk;
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('VOICY_JSON:')) continue;
          let event: {
            type: string;
            message?: string;
            percent?: number;
            library?: ModelRepositoryLibrary;
            error?: string;
          };
          try {
            event = JSON.parse(line.slice(11));
          } catch {
            continue;
          }
          if (event.type === 'result') library = event.library;
          if (event.type === 'error') failure = event.error ?? 'Model operation failed.';
          if (event.message) context?.update(event.message, event.percent);
        }
        buffer = buffer.slice(-8 * 1024 * 1024);
      };
      try {
        await this.processes.run({
          command: python,
          args: [
            '-u',
            script,
            command,
            '--request',
            requestPath,
            ...(id ? ['--id', id] : []),
            ...(revision ? ['--revision', revision] : []),
          ],
          category: 'model repositories',
          jobId: context?.id,
          signal: context?.signal,
          timeoutMs: command === 'list' ? 30000 : undefined,
          env: {
            ...process.env,
            PYTHONIOENCODING: 'utf-8',
            PYTHONUNBUFFERED: '1',
            VOICY_MODEL_REPO_TOKEN: command === 'check' || command === 'update' ? this.settings.token() || '' : '',
          },
          onStdout: consume,
        });
        consume('\n');
      } catch (error) {
        consume('\n');
        if (context?.signal.aborted)
          throw new Error(
            'Model operation cancelled. The previous selection is unchanged unless activation already finished.'
          );
        throw new Error(failure || (error instanceof ProcessError ? error.diagnostic || error.message : String(error)));
      }
      if (!library) throw new Error('The model repository manager returned no inventory.');
      return library;
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}
export function assertModelRepository(id: unknown): asserts id is string {
  if (
    typeof id !== 'string' ||
    ![...catalog.models.map((model) => model.id), ...WHISPER_MODELS.map((model) => `whisper-${model.id}`)].includes(id)
  )
    throw new Error('Choose a supported model repository.');
}
