import { app } from 'electron';
import { openAsBlob, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, rm, stat, rename, readdir, copyFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { homedir, freemem } from 'node:os';
import { join, isAbsolute, extname, dirname, resolve, relative, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../../shared/types';
import type {
  CharacterReplacementSettings,
  CharacterReplacementStatus,
  CharacterReplacementModel,
  CharacterReplacementRequest,
  CharacterReplacementResult,
  CharacterReplacementRun,
  CharacterMemoryProtection,
} from '../../shared/characterReplacement';
import catalog from '../../../resources/character-replacement-models.json';
import { validateCharacterReplacement } from '../../shared/characterReplacement';
import {
  characterReplacementGraph,
  missingCharacterNodes,
  validateCharacterGraph,
  type NodeRegistry,
} from './characterReplacementGraph';
import { ProcessRunner } from '../jobs/processRunner';
import {
  characterSegments,
  observeCharacterProgress,
  type ProgressConnection,
  type RenderStage,
} from './characterRenderProgress';

const base = 'http://127.0.0.1:8188';
type Context = { id: string; signal: AbortSignal; update: (message: string, percent?: number) => void };
type PendingSegment = { id: string; promptId: string; localOutput?: string; saved?: CharacterReplacementResult };

export class CharacterReplacementService {
  private busy = false;
  private targetedInterrupt = false;
  private currentRun?: CharacterReplacementRun;
  private persistence: Promise<void> = Promise.resolve();
  constructor(
    private readonly userData = app.getPath('userData'),
    private readonly processes = new ProcessRunner(),
    private readonly request: typeof fetch = fetch,
    private readonly observeProgress = observeCharacterProgress
  ) {}

  async getSettings(): Promise<CharacterReplacementSettings> {
    const defaults = {
      comfyPath: join(homedir(), 'Desktop', 'comfy_ui_video', 'ComfyUI'),
      modelDirectory: 'G:\\COMFY_MODELS\\models\\ComfyUI',
      outputDirectory: 'G:\\COMFY_MODELS\\Outputs\\voicy\\character-replacement',
    };
    try {
      return validateSettings({
        ...defaults,
        ...JSON.parse(await readFile(join(this.userData, 'character-replacement.json'), 'utf8')),
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaults;
      throw error;
    }
  }
  async saveSettings(value: unknown): Promise<CharacterReplacementSettings> {
    if (this.busy) throw new Error('Wait for the current character replacement job.');
    const settings = validateSettings(value);
    await mkdir(this.userData, { recursive: true });
    await writeFile(join(this.userData, 'character-replacement.json'), JSON.stringify(settings, null, 2));
    return settings;
  }
  async getStatus(): Promise<CharacterReplacementStatus> {
    const settings = await this.getSettings();
    const progress = await this.getProgress();
    let manifest: { models?: Record<string, { hash?: string; mtimeNs?: number }> } = {};
    try {
      manifest = JSON.parse(await readFile(join(settings.modelDirectory, 'voicy-character-replacement.json'), 'utf8'));
    } catch {}
    const models: CharacterReplacementModel[] = await Promise.all(
      catalog.models.map(async (model) => {
        const file = await stat(join(settings.modelDirectory, model.destination)).catch(() => undefined);
        const verified = manifest.models?.[model.key];
        return {
          key: model.key,
          title: model.title,
          filename: model.destination,
          bytes: model.size,
          revision: model.revision,
          sourceUrl: `https://huggingface.co/${model.repository}`,
          installed: Boolean(
            file &&
            file.size === model.size &&
            verified?.hash === model.hash &&
            Math.abs(file.mtimeMs * 1e6 - (verified.mtimeNs ?? 0)) < 1000
          ),
        };
      })
    );
    let connected = false;
    let setupProgress: CharacterReplacementStatus['setupProgress'];
    try {
      const progress = JSON.parse(
        await readFile(join(settings.modelDirectory, 'voicy-character-download.json'), 'utf8')
      );
      if (
        ['running', 'completed', 'error'].includes(progress.state) &&
        typeof progress.message === 'string' &&
        typeof progress.updatedAt === 'number'
      )
        setupProgress = {
          state: progress.state,
          message: progress.message.slice(0, 1000),
          updatedAt: progress.updatedAt,
          percent:
            typeof progress.percent === 'number' && Number.isFinite(progress.percent)
              ? Math.max(0, Math.min(100, progress.percent))
              : undefined,
        };
    } catch {}
    let missingNodes: string[] = [];
    let diagnostic = 'Start your local ComfyUI engine to check the workflow.';
    try {
      const response = await this.request(base + '/object_info', { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) throw new Error('ComfyUI node discovery failed.');
      const info = (await response.json()) as NodeRegistry;
      connected = true;
      const stats = (await this.request(base + '/system_stats', { signal: AbortSignal.timeout(10_000) }).then(
        (response) => response.json()
      )) as { system?: { comfyui_version?: string; argv?: string[] } };
      const version = stats.system?.comfyui_version?.split('.').map(Number);
      this.targetedInterrupt = Boolean(version && (version[0] > 0 || version[1] >= 46));
      if (!this.targetedInterrupt)
        throw new Error('Character replacement requires ComfyUI 0.46 or newer for job-scoped cancellation.');
      const argv = stats.system?.argv ?? [];
      const modelsIndex = argv.indexOf('--models-directory');
      if (
        modelsIndex < 0 ||
        !argv[modelsIndex + 1] ||
        resolve(argv[modelsIndex + 1]).toLowerCase() !== resolve(settings.modelDirectory).toLowerCase()
      )
        throw new Error('ComfyUI must use the shared model folder selected in Setup (--models-directory).');
      missingNodes = missingCharacterNodes(info);
      diagnostic = missingNodes.length
        ? 'Install local dependencies, then restart ComfyUI to load the H3 nodes.'
        : 'Local ComfyUI connected · Openjutsu / MiniMax H3';
      if (!missingNodes.length && models.every((model) => model.installed)) {
        const fixture = characterReplacementGraph(
          {
            sourcePath: '',
            targetPath: '',
            startSeconds: 0,
            durationSeconds: 5,
            resolution: '480p',
            seed: 0,
            preview: false,
            includeHats: true,
            useSourceAudio: false,
          },
          'status',
          'reference.png',
          'source.mp4'
        );
        validateCharacterGraph(fixture, info);
      }
    } catch (error) {
      diagnostic = connected ? String((error as Error).message) : diagnostic;
      if (connected) missingNodes.push('model-path-configuration');
    }
    if (!progress.run) progress.run = await this.recoverPreviousClips(settings, connected);
    if (connected && !progress.memoryProtection?.protected)
      diagnostic = 'ComfyUI is connected without the RAM guard. Stop that instance, then use Start protected ComfyUI.';
    return {
      settings,
      models,
      connected,
      missingNodes,
      diagnostic,
      ready:
        connected &&
        Boolean(progress.memoryProtection?.protected) &&
        !missingNodes.length &&
        models.every((model) => model.installed),
      workflowRevision: catalog.workflowRevision,
      setupProgress,
      ...progress,
    };
  }
  async getProgress(): Promise<Pick<CharacterReplacementStatus, 'run' | 'memoryProtection'>> {
    const settings = await this.getSettings();
    let memoryProtection: CharacterMemoryProtection | undefined;
    try {
      memoryProtection = JSON.parse(await readFile(engineStatusPath(settings), 'utf8'));
      if (memoryProtection)
        memoryProtection.protected =
          memoryProtection.protected &&
          memoryProtection.state === 'running' &&
          Date.now() - memoryProtection.updatedAt < 5000;
    } catch {}
    let run = this.currentRun;
    if (!run) {
      try {
        run = JSON.parse(await readFile(join(this.userData, 'character-replacement-run.json'), 'utf8'));
      } catch {}
      if (run?.state === 'running' && !this.busy) {
        run.state = 'interrupted';
        run.error =
          memoryProtection?.error ??
          'Voicy was restarted during a render. Check the saved clips and ComfyUI queue before retrying.';
        run.stage = 'Render interrupted';
        run.etaSeconds = undefined;
        await this.persistRun(run);
      }
    }
    return { run, memoryProtection };
  }
  private persistRun(run: CharacterReplacementRun): Promise<void> {
    const snapshot = JSON.stringify(run, null, 2);
    this.persistence = this.persistence
      .catch(() => {})
      .then(async () => {
        await mkdir(this.userData, { recursive: true });
        const path = join(this.userData, 'character-replacement-run.json');
        const temporary = path + '.' + randomUUID() + '.tmp';
        try {
          await writeFile(temporary, snapshot);
          for (let attempt = 0; ; attempt++) {
            try {
              await rename(temporary, path);
              break;
            } catch (error) {
              if (attempt >= 24 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? ''))
                throw error;
              await new Promise((resolve) => setTimeout(resolve, 20));
            }
          }
        } finally {
          await rm(temporary, { force: true }).catch(() => {});
        }
      });
    return this.persistence;
  }
  private async recoverPreviousClips(
    settings: CharacterReplacementSettings,
    connected: boolean
  ): Promise<CharacterReplacementRun | undefined> {
    try {
      const candidates = await Promise.all(
        (await readdir(settings.outputDirectory))
          .filter((name) => /^[\da-f-]{36}-pending\.json$/i.test(name))
          .map(async (name) => ({
            path: join(settings.outputDirectory, name),
            info: await stat(join(settings.outputDirectory, name)),
          }))
      );
      const ranked = candidates.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs);
      let latest = ranked[0];
      const outputRoot = join(dirname(dirname(settings.modelDirectory)), 'Outputs');
      // Prefer a recoverable render over a newer attempt that never saved a clip.
      for (const candidate of ranked.slice(0, 50)) {
        const id = basename(candidate.path).slice(0, 36);
        const saved = await readdir(join(outputRoot, 'h3_chains', 'voicy-' + id, '.h3', 'checkpoints')).catch(
          () => [] as string[]
        );
        if (saved.some((name) => /^clip_\d+\.json$/.test(name))) {
          latest = candidate;
          break;
        }
      }
      if (!latest) return;
      const receipt = JSON.parse(await readFile(latest.path, 'utf8'));
      if (!/^[\da-f-]{36}$/i.test(receipt.id)) return;
      const checkpoints = join(outputRoot, 'h3_chains', 'voicy-' + receipt.id, '.h3', 'checkpoints');
      const clips: CharacterReplacementRun['segments'] = [];
      for (const name of (await readdir(checkpoints).catch(() => [] as string[]))
        .filter((name) => /^clip_\d+\.json$/.test(name))
        .sort()) {
        const path = join(checkpoints, name);
        const checkpoint = JSON.parse(await readFile(path, 'utf8'));
        const saved = checkpoint.segment;
        if (typeof saved?.segment !== 'string') continue;
        const outputPath = resolve(outputRoot, saved.segment);
        const withinRoot = relative(outputRoot, outputPath);
        if (
          withinRoot.startsWith('..') ||
          isAbsolute(withinRoot) ||
          !(await stat(outputPath).catch(() => undefined))?.isFile()
        )
          continue;
        const durationSeconds = Number(saved.delivered_frames) / Number(checkpoint.compatibility?.fps ?? 24);
        if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) continue;
        clips.push({
          outputPath,
          metadataPath: path,
          promptId: receipt.promptId ?? '',
          preview: false,
          startSeconds:
            Number(receipt.request?.startSeconds ?? 0) + clips.reduce((sum, clip) => sum + clip.durationSeconds, 0),
          durationSeconds,
        });
      }
      const completedSeconds = clips.reduce((sum, clip) => sum + clip.durationSeconds, 0);
      const totalSeconds = Number(receipt.request?.durationSeconds ?? 60);
      const run: CharacterReplacementRun = {
        id: receipt.id,
        request: validateCharacterReplacement(receipt.request),
        pendingPromptId: receipt.promptId,
        state: 'interrupted',
        startedAt: latest.info.mtimeMs,
        updatedAt: Date.now(),
        elapsedSeconds: 0,
        stage: 'Previous render interrupted · recovered saved clips',
        percent: Math.min(95, (95 * completedSeconds) / totalSeconds),
        completedSeconds,
        totalSeconds,
        segmentIndex: clips.length + 1,
        segmentCount: Math.max(clips.length + 1, Math.ceil(totalSeconds / 6)),
        segments: clips,
        error: connected
          ? 'An earlier render was interrupted or lost tracking. Saved clips are available below. Its pending receipt was kept; check the queue before retrying.'
          : 'ComfyUI is not running. The previous render did not finish. Saved clips are available below; the pending receipt was kept.',
      };
      await this.persistRun(run);
      return run;
    } catch {
      return undefined;
    }
  }
  async install(context: Context): Promise<CharacterReplacementStatus> {
    return this.exclusive(async () => {
      const settings = await this.getSettings();
      const script = app.isPackaged
        ? join(process.resourcesPath, 'character_replacement_setup.py')
        : join(app.getAppPath(), 'resources', 'character_replacement_setup.py');
      let buffer = '',
        failure = '';
      await this.processes
        .run({
          command: python(settings),
          args: ['-u', script, 'install', '--models', settings.modelDirectory, '--comfy', settings.comfyPath],
          category: 'character replacement setup',
          signal: context.signal,
          env: {
            ...process.env,
            PYTHONUNBUFFERED: '1',
            HF_HOME: join(dirname(dirname(settings.modelDirectory)), '.huggingface'),
            HF_XET_CACHE: join(dirname(dirname(settings.modelDirectory)), '.huggingface', 'xet'),
          },
          onStdout: (chunk) => {
            buffer += chunk;
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';
            for (const line of lines)
              if (line.startsWith('VOICY_JSON:')) {
                const event = JSON.parse(line.slice(11));
                if (event.message) context.update(event.message, event.percent);
                if (event.error) failure = event.error;
              }
          },
        })
        .catch((error) => {
          throw new Error(failure || error.message);
        });
      return this.getStatus();
    });
  }
  async startEngine(): Promise<CharacterReplacementStatus> {
    const status = await this.getStatus();
    if (status.connected) {
      if (!status.memoryProtection?.protected) throw new Error(status.diagnostic);
      return status;
    }
    const settings = status.settings;
    if (!existsSync(join(settings.comfyPath, 'main.py')) || !existsSync(python(settings)))
      throw new Error('Choose the existing ComfyUI installation in Setup first.');
    const root = dirname(dirname(settings.modelDirectory));
    await mkdir(join(root, 'temp'), { recursive: true });
    const child = spawn(
      python(settings),
      [
        '-u',
        resource('character_comfy_launcher.py'),
        'launch',
        '--comfy',
        settings.comfyPath,
        '--status',
        engineStatusPath(settings),
        '--',
        '--listen',
        '127.0.0.1',
        '--port',
        '8188',
        '--models-directory',
        settings.modelDirectory,
        '--input-directory',
        join(root, 'input'),
        '--output-directory',
        join(root, 'Outputs'),
        '--temp-directory',
        join(root, 'temp'),
        '--user-directory',
        join(root, 'user'),
        '--cache-none',
        '--disable-fast-disk',
        '--disable-pinned-memory',
        '--disable-async-offload',
        '--reserve-vram',
        '1',
        '--max-upload-size',
        '512',
      ],
      {
        cwd: settings.comfyPath,
        windowsHide: true,
        detached: true,
        stdio: 'ignore',
        env: { ...process.env, AIOHTTP_NOSENDFILE: '1' },
      }
    );
    await new Promise<void>((resolve, reject) => {
      child.once('spawn', resolve);
      child.once('error', reject);
    });
    child.unref();
    for (let attempt = 0; attempt < 60; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      try {
        const protection = (await this.getProgress()).memoryProtection;
        if (protection?.state === 'error') throw new Error(protection.error ?? 'Protected ComfyUI could not start.');
        const response = await this.request(base + '/system_stats', { signal: AbortSignal.timeout(1000) });
        if (response.ok) return this.getStatus();
      } catch (error) {
        const protection = (await this.getProgress()).memoryProtection;
        if (protection?.state === 'error') throw new Error(protection.error ?? String(error));
      }
    }
    throw new Error('ComfyUI is still starting or could not start. Check its installation, then refresh.');
  }
  async generate(
    value: CharacterReplacementRequest,
    config: AppConfig,
    context: Context
  ): Promise<CharacterReplacementResult> {
    return this.renderBatch(value, config, context);
  }
  async resume(runId: string, config: AppConfig, context: Context): Promise<CharacterReplacementResult> {
    return this.renderBatch(undefined, config, context, runId);
  }
  async inspectVideo(path: string, config: AppConfig): Promise<number> {
    if (typeof path !== 'string' || !isAbsolute(path) || !(await stat(path)).isFile())
      throw new Error('Choose an existing local video.');
    const inspected = await this.processes
      .run({
        command: config.videoSubtitles.ffmpegPath.trim() || 'ffmpeg',
        args: ['-hide_banner', '-i', path],
        category: 'inspect character video duration',
        timeoutMs: 15_000,
      })
      .catch((error) => ({ stderr: String(error.diagnostic ?? error.message) }));
    const timing = inspected.stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    const duration = timing ? Number(timing[1]) * 3600 + Number(timing[2]) * 60 + Number(timing[3]) : 0;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Could not read the video duration.');
    return duration;
  }
  private async renderBatch(
    input: CharacterReplacementRequest | undefined,
    config: AppConfig,
    context: Context,
    resumeId?: string
  ): Promise<CharacterReplacementResult> {
    return this.exclusive(async () => {
      const settings = await this.getSettings();
      const previous = (await this.getProgress()).run;
      if (resumeId && (!previous || previous.id !== resumeId || !previous.request))
        throw new Error('This saved render is no longer available. Refresh before resuming.');
      const resumed = resumeId ? previous! : undefined;
      if (resumed?.state === 'completed' && resumed.result) return resumed.result;
      const value = validateCharacterReplacement(resumed?.request ?? input);
      if (!resumed && previous?.pendingPromptId) {
        const queue = (await this.request(base + '/queue', {
          signal: AbortSignal.any([context.signal, AbortSignal.timeout(10_000)]),
        }).then((response) => response.json())) as { queue_running?: unknown[][]; queue_pending?: unknown[][] };
        if (
          [...(queue.queue_running ?? []), ...(queue.queue_pending ?? [])].some(
            (entry) => entry[1] === previous.pendingPromptId
          )
        )
          throw new Error(
            'The previous render is still in the ComfyUI queue. Cancel or finish that render before starting another.'
          );
      }
      if (!resumed && previous?.pendingSegmentId && !previous.pendingPromptId)
        throw new Error('The previous submission was not confirmed. Use Resume render to check it first.');
      const durations = characterSegments(value.preview ? 3 : value.durationSeconds);
      const run: CharacterReplacementRun = resumed ?? {
        id: randomUUID(),
        request: value,
        state: 'running',
        startedAt: Date.now(),
        updatedAt: Date.now(),
        elapsedSeconds: 0,
        stage: 'Preparing video batches',
        percent: 0,
        segmentIndex: 1,
        segmentCount: durations.length,
        completedSeconds: 0,
        totalSeconds: durations.reduce((a, b) => a + b, 0),
        segments: [],
      };
      if (resumed) await this.validateSavedSegments(run, value, durations);
      run.startedAt = Date.now() - run.elapsedSeconds * 1000;
      run.state = 'running';
      run.error = undefined;
      run.diagnosticPath = undefined;
      run.etaSeconds = undefined;
      run.stage = resumed ? 'Checking saved clips and the previous ComfyUI job' : run.stage;
      this.currentRun = run;
      let fraction = 0;
      let persistenceError: unknown;
      const update = (message: string, clipFraction = fraction, stage?: RenderStage) => {
        fraction = Math.max(fraction, clipFraction);
        if (run.stage !== message) {
          run.stageStartedAt = Date.now();
          run.stagePercent = undefined;
          run.stageEtaSeconds = undefined;
        }
        run.stage = message;
        run.updatedAt = Date.now();
        run.elapsedSeconds = (run.updatedAt - run.startedAt) / 1000;
        run.percent = Math.max(run.percent, Math.min(95, (95 * (run.segmentIndex - 1 + fraction)) / durations.length));
        if (stage) {
          run.stagePercent = stage.stagePercent;
          run.stageEtaSeconds = stage.stageEtaSeconds;
        }
        if (run.completedSeconds > 0) {
          const representedSeconds =
            run.completedSeconds +
            (run.segments.length < run.segmentIndex ? fraction * durations[run.segmentIndex - 1] : 0);
          const secondsPerVideoSecond = run.elapsedSeconds / representedSeconds;
          run.etaSeconds = Math.max(0, secondsPerVideoSecond * (run.totalSeconds - representedSeconds));
        }
        context.update(message, run.percent);
      };
      await this.persistRun(run);
      const heartbeat = setInterval(() => {
        run.updatedAt = Date.now();
        run.elapsedSeconds = (run.updatedAt - run.startedAt) / 1000;
        void this.persistRun(run).catch((error) => {
          persistenceError = error;
        });
      }, 1000);
      const runDirectory = join(settings.outputDirectory, run.id + '-clips');
      try {
        if (freemem() < 4 * 1024 ** 3)
          throw new Error(
            'Less than 4 GiB RAM is available. Close other large apps before rendering; 2 GiB is reserved as the OS protection target.'
          );
        await mkdir(runDirectory, { recursive: true });
        for (let index = run.segments.length; index < durations.length && !run.sourceEnded; index++) {
          context.signal.throwIfAborted();
          if (persistenceError) throw persistenceError;
          run.segmentIndex = index + 1;
          fraction = 0;
          run.stagePercent = undefined;
          run.stageEtaSeconds = undefined;
          run.stageStartedAt = Date.now();
          update(`Clip ${index + 1}/${durations.length} · preparing`);
          const segmentRequest = {
            ...value,
            startSeconds: value.startSeconds + run.completedSeconds,
            durationSeconds: durations[index],
          };
          const pending = resumed
            ? await this.recoverPendingSegment(run, settings, segmentRequest, context)
            : undefined;
          const segment =
            pending?.saved ??
            (await this.generateSegment(
              segmentRequest,
              config,
              {
                ...context,
                update: (message) => {
                  if (!message.startsWith('Generating with H3') || fraction === 0)
                    update(`Clip ${index + 1}/${durations.length} · ${message}`);
                },
              },
              (stage) => update(`Clip ${index + 1}/${durations.length} · ${stage.message}`, stage.fraction, stage),
              pending
            ));
          const metadata = JSON.parse(await readFile(segment.metadataPath, 'utf8'));
          const actualDuration = Math.min(durations[index], metadata.actualDurationSeconds);
          run.segments.push({
            ...segment,
            startSeconds: value.startSeconds + run.completedSeconds,
            durationSeconds: actualDuration,
          });
          run.pendingPromptId = undefined;
          run.pendingSegmentId = undefined;
          run.completedSeconds += actualDuration;
          run.sourceEnded = actualDuration < durations[index] - 1 / 24;
          fraction = 1;
          update(`Clip ${index + 1}/${durations.length} · saved`, 1);
          await this.persistRun(run);
          await writeFile(join(runDirectory, 'manifest.json'), JSON.stringify(run, null, 2));
          if (typeof metadata.id === 'string' && /^[\da-f-]{36}$/i.test(metadata.id))
            await rm(join(settings.outputDirectory, metadata.id + '-pending.json'), { force: true }).catch(() => {});
          if (run.sourceEnded) break;
        }
        context.signal.throwIfAborted();
        let result: CharacterReplacementResult;
        if (run.segments.length === 1) result = run.segments[0];
        else {
          run.stage = 'Joining saved clips and restoring the original soundtrack';
          run.stageStartedAt = Date.now();
          run.percent = 97;
          run.stagePercent = undefined;
          context.update(run.stage, run.percent);
          await this.persistRun(run);
          const list = join(runDirectory, 'concat.txt');
          // Paths are generated by this service. FFmpeg concat quoting also handles user folder apostrophes.
          await writeFile(
            list,
            run.segments
              .map((clip) => `file '${clip.outputPath.replaceAll('\\', '/').replaceAll("'", "'\\''")}'`)
              .join('\n')
          );
          const outputPath = join(settings.outputDirectory, `${run.id}-voicy.mp4`);
          const partial = join(runDirectory, 'joined-part.mp4');
          const hasAudio = JSON.parse(await readFile(run.segments[0].metadataPath, 'utf8')).hasSourceAudio;
          const args = [
            '-hide_banner',
            '-y',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            list,
            '-ss',
            String(value.startSeconds),
            '-i',
            value.targetPath,
            '-map',
            '0:v:0',
            '-map',
            hasAudio ? '1:a:0' : '0:a:0',
            '-c:v',
            'copy',
            '-c:a',
            'aac',
            '-t',
            String(run.completedSeconds),
            '-movflags',
            '+faststart',
            partial,
          ];
          await this.processes.run({
            command: config.videoSubtitles.ffmpegPath.trim() || 'ffmpeg',
            args,
            category: 'join character clips',
            signal: context.signal,
            timeoutMs: 120_000,
          });
          await rename(partial, outputPath);
          const metadataPath = join(settings.outputDirectory, `${run.id}-voicy.json`);
          await writeFile(
            metadataPath,
            JSON.stringify(
              {
                ...value,
                engine: 'Openjutsu / MiniMax H3',
                workflowRevision: catalog.workflowRevision,
                batching: 'sequential clips at most 6 seconds',
                actualDurationSeconds: run.completedSeconds,
                segments: run.segments,
              },
              null,
              2
            )
          );
          result = { outputPath, metadataPath, preview: value.preview, promptId: run.segments.at(-1)!.promptId };
        }
        run.state = 'completed';
        run.stage = 'Video saved';
        run.percent = 100;
        run.etaSeconds = 0;
        run.result = result;
        return result;
      } catch (error) {
        run.state = context.signal.aborted ? 'cancelled' : 'error';
        run.error = error instanceof Error ? error.message : String(error);
        run.stage = context.signal.aborted
          ? 'Render cancelled · saved clips kept'
          : 'Render stopped · saved clips kept';
        run.etaSeconds = undefined;
        run.stageEtaSeconds = undefined;
        const protection = (await this.getProgress()).memoryProtection;
        run.diagnosticPath = protection?.logPath;
        throw error;
      } finally {
        clearInterval(heartbeat);
        run.updatedAt = Date.now();
        run.elapsedSeconds = (run.updatedAt - run.startedAt) / 1000;
        await this.persistRun(run);
        await mkdir(runDirectory, { recursive: true });
        await writeFile(join(runDirectory, 'manifest.json'), JSON.stringify(run, null, 2));
      }
    });
  }
  private async validateSavedSegments(
    run: CharacterReplacementRun,
    value: CharacterReplacementRequest,
    durations: number[]
  ) {
    if (run.segments.length > durations.length) throw new Error('The saved clip list does not match this render.');
    let completed = 0;
    for (const [index, clip] of run.segments.entries()) {
      if (!(await stat(clip.outputPath).catch(() => undefined))?.isFile())
        throw new Error(`Saved clip ${index + 1} is missing. Restore it before resuming, or start a new render.`);
      const metadata = JSON.parse(await readFile(clip.metadataPath, 'utf8'));
      if (
        !sameRequest(metadata, {
          ...value,
          startSeconds: value.startSeconds + completed,
          durationSeconds: durations[index],
        }) ||
        Math.abs(clip.startSeconds - value.startSeconds - completed) > 1 / 24 ||
        !Number.isFinite(clip.durationSeconds) ||
        clip.durationSeconds <= 0 ||
        clip.durationSeconds > durations[index] + 1 / 24 ||
        !Number.isFinite(metadata.actualDurationSeconds) ||
        Math.abs(metadata.actualDurationSeconds - clip.durationSeconds) > 1 / 24
      )
        throw new Error(`Saved clip ${index + 1} does not match the original render settings.`);
      completed += clip.durationSeconds;
    }
    run.completedSeconds = completed;
    run.segmentCount = durations.length;
    run.totalSeconds = durations.reduce((sum, duration) => sum + duration, 0);
    if (run.segments.length && run.segments.at(-1)!.durationSeconds < durations[run.segments.length - 1] - 1 / 24)
      run.sourceEnded = true;
  }
  private async recoverPendingSegment(
    run: CharacterReplacementRun,
    settings: CharacterReplacementSettings,
    value: CharacterReplacementRequest,
    context: Context
  ): Promise<PendingSegment | undefined> {
    if (!run.pendingPromptId && !run.pendingSegmentId) return;
    let receipt: any;
    for (const name of await readdir(settings.outputDirectory)) {
      if (!/^[\da-f-]{36}-pending\.json$/i.test(name)) continue;
      const candidate = await readFile(join(settings.outputDirectory, name), 'utf8')
        .then(JSON.parse)
        .catch(() => undefined);
      if (!candidate) continue;
      if (run.pendingSegmentId ? candidate.id === run.pendingSegmentId : candidate.promptId === run.pendingPromptId) {
        receipt = candidate;
        break;
      }
    }
    if (
      !receipt ||
      !/^[\da-f-]{36}$/i.test(receipt.id) ||
      !sameRequest(receipt.request, value) ||
      receipt.workflowRevision !== catalog.workflowRevision
    )
      throw new Error(
        'The saved submission receipt is missing or does not match this render. The existing job was not resubmitted.'
      );
    if (typeof receipt.promptId !== 'string' || !receipt.promptId)
      throw new Error(
        'The earlier submission was not confirmed. Check its saved receipt and ComfyUI queue before retrying; no duplicate was submitted.'
      );
    const pending: PendingSegment = { id: receipt.id, promptId: receipt.promptId };
    const outputPath = join(settings.outputDirectory, receipt.id + '-voicy.mp4');
    const metadataPath = join(settings.outputDirectory, receipt.id + '-voicy.json');
    if (
      (await stat(outputPath).catch(() => undefined))?.isFile() &&
      (await stat(metadataPath).catch(() => undefined))?.isFile()
    ) {
      const metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
      if (
        !sameRequest(metadata, value) ||
        metadata.promptId !== receipt.promptId ||
        !Number.isFinite(metadata.actualDurationSeconds) ||
        metadata.actualDurationSeconds <= 0 ||
        metadata.actualDurationSeconds > value.durationSeconds + 1 / 24
      )
        throw new Error('The finished clip does not match the saved render.');
      pending.saved = { outputPath, metadataPath, preview: value.preview, promptId: receipt.promptId };
      return pending;
    }
    const nativeOutput = join(settings.outputDirectory, receipt.id + '.mp4');
    const hasNativeOutput = (await stat(nativeOutput).catch(() => undefined))?.isFile();
    const readHistory = async () => {
      const response = await this.request(`${base}/history/${encodeURIComponent(pending.promptId)}`, {
        signal: AbortSignal.any([context.signal, AbortSignal.timeout(15_000)]),
      });
      if (!response.ok) throw new Error('Could not check the previous ComfyUI job.');
      return (await response.json())[pending.promptId];
    };
    try {
      let record = await readHistory();
      if (!record) {
        const response = await this.request(base + '/queue', {
          signal: AbortSignal.any([context.signal, AbortSignal.timeout(10_000)]),
        });
        if (!response.ok) throw new Error('Could not check the ComfyUI queue.');
        const queue = await response.json();
        if (!Array.isArray(queue.queue_running) || !Array.isArray(queue.queue_pending))
          throw new Error('The ComfyUI queue response was incomplete.');
        if ([...queue.queue_running, ...queue.queue_pending].some((entry) => entry[1] === pending.promptId))
          return pending;
        record = await readHistory(); // Close the race between a job leaving the queue and entering history.
      }
      if (record?.status?.completed && record.status.status_str === 'success') {
        if (
          record.prompt?.[3]?.client_id !== receipt.id ||
          record.prompt?.[2]?.['26']?.inputs?.run_name !== 'voicy-' + receipt.id
        )
          throw new Error('ComfyUI output did not match this character replacement job.');
        if (hasNativeOutput) pending.localOutput = nativeOutput;
        return pending;
      }
      if (record && record.status?.status_str !== 'error')
        throw new Error('The previous ComfyUI job has not reached a confirmed state. Try Resume render again.');
      if (hasNativeOutput) return { ...pending, localOutput: nativeOutput };
      // Only a confirmed failed/missing prompt can be replaced. Saved earlier clips stay intact.
      run.pendingPromptId = undefined;
      run.pendingSegmentId = undefined;
      await this.persistRun(run);
      return undefined;
    } catch (error) {
      context.signal.throwIfAborted();
      if (hasNativeOutput && error instanceof TypeError) return { ...pending, localOutput: nativeOutput };
      throw error;
    }
  }
  private async generateSegment(
    value: CharacterReplacementRequest,
    config: AppConfig,
    context: Context,
    progress: (stage: RenderStage) => void,
    resumed?: PendingSegment
  ): Promise<CharacterReplacementResult> {
    const settings = await this.getSettings();
    if (!resumed) {
      const status = await this.getStatus();
      if (!status.ready) throw new Error(status.diagnostic + ' Check local setup before generating.');
    }
    for (const path of resumed ? [value.targetPath] : [value.sourcePath, value.targetPath])
      if (!isAbsolute(path) || !(await stat(path)).isFile()) throw new Error('Choose existing local media files.');
    if (
      !resumed &&
      (!/\.(png|jpe?g|webp)$/i.test(value.sourcePath) || (await stat(value.sourcePath)).size > 20 * 1024 ** 2)
    )
      throw new Error('Choose a PNG, JPEG or WebP picture under 20 MB.');
    const id = resumed?.id ?? randomUUID();
    const root = dirname(dirname(settings.modelDirectory));
    const directory = join(root, 'temp', 'voicy-character', id);
    await mkdir(directory, { recursive: true });
    await mkdir(settings.outputDirectory, { recursive: true });
    let promptId: string | undefined = resumed?.promptId;
    let observation: ProgressConnection | undefined;
    let engineError: string | undefined;
    const duration = value.preview ? 3 : value.durationSeconds;
    const outputPath = join(settings.outputDirectory, `${id}-voicy.mp4`);
    const metadataPath = join(settings.outputDirectory, `${id}-voicy.json`);
    try {
      context.update('Preparing the selected video section');
      const trimmed = join(directory, 'source.mp4');
      const ffmpeg = config.videoSubtitles.ffmpegPath.trim() || 'ffmpeg';
      // Add silence only when needed, so every node can safely access the soundtrack.
      const probe = await this.processes
        .run({
          command: ffmpeg,
          args: ['-hide_banner', '-i', value.targetPath],
          category: 'inspect character video',
          signal: context.signal,
        })
        .catch((error) => ({ stdout: '', stderr: String(error.diagnostic ?? error.message), exitCode: 1 }));
      const hasAudio = /Stream[^\n]*Audio:/.test(probe.stderr);
      const args = ['-hide_banner', '-y', '-ss', String(value.startSeconds), '-i', value.targetPath];
      if (!hasAudio) args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
      args.push(
        '-t',
        String(duration),
        '-map',
        '0:v:0',
        '-map',
        hasAudio ? '0:a:0' : '1:a:0',
        '-vf',
        `fps=24,scale=w='min(iw,${(value.preview ? 480 : Number(value.resolution.slice(0, -1))) * 2})':h='min(ih,${value.preview ? 480 : Number(value.resolution.slice(0, -1))})':force_original_aspect_ratio=decrease:force_divisible_by=2`,
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '18',
        '-c:a',
        'aac',
        '-shortest',
        trimmed
      );
      await this.processes.run({
        command: ffmpeg,
        args,
        category: 'prepare character video',
        signal: context.signal,
        timeoutMs: 120_000,
      });
      const inspected = await this.processes
        .run({
          command: ffmpeg,
          args: ['-hide_banner', '-i', trimmed],
          category: 'inspect prepared character video',
          signal: context.signal,
          timeoutMs: 15_000,
        })
        .catch((error) => ({ stdout: '', stderr: String(error.diagnostic ?? error.message), exitCode: 1 }));
      const timing = inspected.stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      const actualDurationSeconds = timing ? Number(timing[1]) * 3600 + Number(timing[2]) * 60 + Number(timing[3]) : 0;
      if (actualDurationSeconds < 2.5)
        throw new Error('Choose a start time with at least 2.5 seconds of video remaining.');
      if (!resumed) {
        const upload = async (path: string, filename: string, mime: string) => {
          const form = new FormData();
          form.append('image', await openAsBlob(path, { type: mime }), filename);
          form.append('type', 'input');
          form.append('subfolder', 'voicy-character');
          const response = await this.request(base + '/upload/image', {
            method: 'POST',
            body: form,
            redirect: 'error',
            signal: AbortSignal.any([context.signal, AbortSignal.timeout(120_000)]),
          });
          if (!response.ok) throw new Error(`ComfyUI could not accept the input (${response.status}).`);
          const result = (await response.json()) as { name?: string; subfolder?: string; type?: string };
          if (result.name !== filename || result.subfolder !== 'voicy-character' || result.type !== 'input')
            throw new Error('Unexpected ComfyUI upload path.');
          return `voicy-character/${filename}`;
        };
        context.update('Loading the character and video into ComfyUI');
        const image = await upload(
          value.sourcePath,
          `${id}${extname(value.sourcePath).toLowerCase()}`,
          'image/' + (extname(value.sourcePath).toLowerCase() === '.jpg' ? 'jpeg' : extname(value.sourcePath).slice(1))
        );
        const video = await upload(trimmed, `${id}.mp4`, 'video/mp4');
        const graph = characterReplacementGraph(value, id, image, video);
        const info = (await this.request(base + '/object_info', { signal: AbortSignal.timeout(15_000) }).then(
          (response) => response.json()
        )) as NodeRegistry;
        validateCharacterGraph(graph, info);
        observation = this.observeProgress(id, graph, progress, (message) => {
          engineError = message;
        });
        context.signal.throwIfAborted();
        context.update('Submitting character replacement');
        const receipt = join(settings.outputDirectory, `${id}-pending.json`);
        await writeFile(
          receipt,
          JSON.stringify(
            { id, state: 'submission-unconfirmed', request: value, workflowRevision: catalog.workflowRevision },
            null,
            2
          )
        );
        if (this.currentRun) {
          this.currentRun.pendingSegmentId = id;
          await this.persistRun(this.currentRun);
        }
        const submitted = await this.request(base + '/prompt', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ prompt: graph, client_id: id }),
          signal: AbortSignal.timeout(30_000),
        }).catch(() => {
          throw new Error(`Submission was not confirmed. Check ComfyUI for voicy-${id} before retrying.`);
        });
        const result = (await submitted.json()) as { prompt_id?: string; error?: unknown; node_errors?: unknown };
        if (!submitted.ok || typeof result.prompt_id !== 'string')
          throw new Error(
            'ComfyUI rejected the workflow: ' +
              JSON.stringify(result.node_errors ?? result.error ?? submitted.status).slice(0, 2500)
          );
        promptId = result.prompt_id;
        if (this.currentRun) this.currentRun.pendingPromptId = promptId;
        observation.setPromptId(promptId);
        await writeFile(
          join(settings.outputDirectory, `${id}-pending.json`),
          JSON.stringify(
            { id, promptId, state: 'submitted', request: value, workflowRevision: catalog.workflowRevision },
            null,
            2
          )
        );
        if (this.currentRun) await this.persistRun(this.currentRun);
        await writeFile(
          join(directory, 'submitted.json'),
          JSON.stringify({ id, promptId, request: value, workflowRevision: catalog.workflowRevision })
        );
      } else {
        const graph = characterReplacementGraph(
          value,
          id,
          `voicy-character/${id}${extname(value.sourcePath).toLowerCase()}`,
          `voicy-character/${id}.mp4`
        );
        observation = this.observeProgress(id, graph, progress, (message) => {
          engineError = message;
        });
        observation.setPromptId(resumed.promptId);
        context.update('Resuming the existing ComfyUI job');
      }
      if (!promptId) throw new Error('The saved ComfyUI prompt ID is missing.');
      const deadline = Date.now() + 6 * 60 * 60_000;
      let monitoringFailureSince: number | undefined;
      while (Date.now() < deadline) {
        context.signal.throwIfAborted();
        const protection = (await this.getProgress()).memoryProtection;
        // A delayed heartbeat blocks new submissions, but does not prove that an
        // already submitted render stopped. The supervisor enforces its own RAM cap.
        if (!resumed?.localOutput && protection && ['error', 'stopped'].includes(protection.state))
          throw new Error(protection.error ?? 'The protected ComfyUI process stopped. See the saved engine log.');
        if (engineError) throw new Error(engineError);
        let response: Response | undefined;
        let history: Record<string, any> = {};
        if (!resumed?.localOutput) {
          try {
            response = await this.request(`${base}/history/${encodeURIComponent(promptId)}`, {
              signal: AbortSignal.any([context.signal, AbortSignal.timeout(15_000)]),
            });
            if (!response.ok) throw new Error(`Could not check ComfyUI job ${promptId} (HTTP ${response.status}).`);
            history = (await response.json()) as Record<string, any>;
          } catch (error) {
            if (context.signal.aborted) throw error;
            // Retry transport/body failures and temporary server errors, never the submitted prompt.
            if (response && !response.ok && response.status < 500 && ![408, 429].includes(response.status)) throw error;
            monitoringFailureSince ??= Date.now();
            if (Date.now() - monitoringFailureSince >= 5 * 60_000)
              throw new Error(
                'ComfyUI has been unreachable for five minutes. The submitted render may still be running.'
              );
            context.update('Reconnecting to ComfyUI · the existing H3 job remains submitted');
            await waitForPoll(context.signal);
            continue;
          }
          monitoringFailureSince = undefined;
        }
        const record = history[promptId];
        if (record?.status?.status_str === 'error')
          throw new Error('H3 generation failed: ' + JSON.stringify(record.status.messages?.slice(-1)).slice(0, 2000));
        if (resumed?.localOutput || record?.status?.completed) {
          const output = record?.outputs?.['67']?.images?.[0];
          if (
            !resumed?.localOutput &&
            (record.status.status_str !== 'success' ||
              record.prompt?.[3]?.client_id !== id ||
              record.prompt?.[2]?.['26']?.inputs?.run_name !== `voicy-${id}` ||
              output?.type !== 'output' ||
              output?.subfolder?.replaceAll('\\', '/') !== 'voicy/character-replacement' ||
              !new RegExp(`^${id}(?:_\\d+)?\\.mp4$`).test(output?.filename ?? ''))
          )
            throw new Error('ComfyUI output did not match this character replacement job.');
          context.update('Saving the finished video');
          const partial = join(directory, 'output.mp4');
          if (resumed?.localOutput) {
            await copyFile(resumed.localOutput, partial);
          } else {
            const url = new URL(base + '/view');
            for (const key of ['filename', 'subfolder', 'type']) url.searchParams.set(key, output[key]);
            const media = await this.request(url, {
              signal: AbortSignal.any([context.signal, AbortSignal.timeout(120_000)]),
            });
            if (!media.ok || !media.body)
              throw new Error('The output could not be downloaded. It remains in ComfyUI output.');
            await pipeline(Readable.fromWeb(media.body as any), createWriteStream(partial), { signal: context.signal });
          }
          // H3 rounds temporal lengths to groups of four frames. Normalize each bounded clip
          // to its source duration before concat, so those rounding errors cannot accumulate.
          context.update('Aligning the clip with the source soundtrack');
          const aligned = join(directory, 'aligned.mp4');
          await this.processes.run({
            command: ffmpeg,
            category: 'align character clip',
            signal: context.signal,
            timeoutMs: 120_000,
            args: [
              '-hide_banner',
              '-y',
              '-i',
              partial,
              '-i',
              trimmed,
              '-map',
              '0:v:0',
              '-map',
              '1:a:0',
              '-vf',
              `tpad=stop_mode=clone:stop_duration=1,trim=duration=${actualDurationSeconds},setpts=PTS-STARTPTS,fps=24`,
              '-t',
              String(actualDurationSeconds),
              '-c:v',
              'libx264',
              '-preset',
              'fast',
              '-crf',
              '18',
              '-pix_fmt',
              'yuv420p',
              '-c:a',
              'aac',
              '-movflags',
              '+faststart',
              aligned,
            ],
          });
          await rename(aligned, outputPath);
          await writeFile(
            metadataPath,
            JSON.stringify(
              {
                ...value,
                id,
                promptId,
                engine: 'Openjutsu / MiniMax H3',
                workflowRevision: catalog.workflowRevision,
                models: catalog.models,
                createdAt: new Date().toISOString(),
                hasSourceAudio: hasAudio,
                actualDurationSeconds,
              },
              null,
              2
            )
          );
          // Keep the receipt until the batch manifest records this clip. A crash
          // between exporting and recording can then recover the existing export.
          return { outputPath, metadataPath, preview: value.preview, promptId };
        }
        try {
          const queueResponse = await this.request(base + '/queue', {
            signal: AbortSignal.any([context.signal, AbortSignal.timeout(10_000)]),
          });
          if (!queueResponse.ok) throw new Error('Queue status temporarily unavailable.');
          const queue = (await queueResponse.json()) as { queue_running?: unknown[][] };
          context.update(
            queue.queue_running?.some((entry) => entry[1] === promptId)
              ? 'Generating with H3 · tracking, description and video sampling'
              : 'Waiting in the shared ComfyUI queue'
          );
        } catch (error) {
          if (context.signal.aborted) throw error;
          // Queue details only refine the label; history remains the completion authority.
          context.update('Waiting for ComfyUI progress · the existing H3 job remains submitted');
        }
        await waitForPoll(context.signal);
      }
      throw new Error(`Job ${promptId} exceeded the waiting limit. Check ComfyUI before retrying.`);
    } catch (error) {
      if (context.signal.aborted && promptId) await this.cancelPrompt(promptId);
      await rm(outputPath, { force: true }).catch(() => {});
      await rm(metadataPath, { force: true }).catch(() => {});
      if (!context.signal.aborted && promptId)
        throw new Error(
          `${error instanceof Error ? error.message : String(error)}\nComfyUI job ${promptId}: check the queue and saved pending receipt before retrying.`
        );
      throw error;
    } finally {
      observation?.close();
      await rm(directory, { recursive: true, force: true });
    }
  }
  private async cancelPrompt(promptId: string): Promise<void> {
    // ComfyUI 0.46 supports a prompt_id guard: never issue a global interrupt on the shared engine.
    const calls: [string, unknown][] = [['/queue', { delete: [promptId] }]];
    if (this.targetedInterrupt) calls.push(['/interrupt', { prompt_id: promptId }]);
    for (const [path, body] of calls)
      await this.request(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      }).catch(() => undefined);
  }
  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('A character replacement job is already running.');
    this.busy = true;
    try {
      return await work();
    } finally {
      this.busy = false;
    }
  }
}
function sameRequest(candidate: any, request: CharacterReplacementRequest): boolean {
  return (
    Boolean(candidate) &&
    (
      [
        'sourcePath',
        'targetPath',
        'startSeconds',
        'durationSeconds',
        'resolution',
        'seed',
        'preview',
        'includeHats',
        'useSourceAudio',
      ] as const
    ).every((key) => candidate[key] === request[key])
  );
}
function waitForPoll(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new Error('Character replacement cancelled.'));
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(done, 1500);
    function done() {
      signal.removeEventListener('abort', abort);
      resolve();
    }
    function abort() {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      reject(new Error('Character replacement cancelled.'));
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}
function python(settings: CharacterReplacementSettings): string {
  return join(settings.comfyPath, '.venv', 'Scripts', 'python.exe');
}
function engineStatusPath(settings: CharacterReplacementSettings): string {
  return join(dirname(dirname(settings.modelDirectory)), 'temp', 'voicy-character-engine.json');
}
function resource(name: string): string {
  return app.isPackaged ? join(process.resourcesPath, name) : join(app.getAppPath(), 'resources', name);
}
function validateSettings(value: unknown): CharacterReplacementSettings {
  if (!value || typeof value !== 'object') throw new Error('Choose local setup folders.');
  const settings = value as CharacterReplacementSettings;
  for (const key of ['comfyPath', 'modelDirectory', 'outputDirectory'] as const)
    if (typeof settings[key] !== 'string' || !isAbsolute(settings[key]) || settings[key].includes('\0'))
      throw new Error('Use absolute local folder paths.');
  return {
    comfyPath: settings.comfyPath.trim(),
    modelDirectory: settings.modelDirectory.trim(),
    outputDirectory: settings.outputDirectory.trim(),
  };
}
