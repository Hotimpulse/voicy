import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CharacterReplacementService } from './characterReplacementService';
import { characterReplacementGraph } from './characterReplacementGraph';
import { defaultConfig } from '../../shared/defaultConfig';
import type { CharacterReplacementRequest, CharacterReplacementRun } from '../../shared/characterReplacement';
import type { ProcessRunner } from '../jobs/processRunner';
import catalog from '../../../resources/character-replacement-models.json';

vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => process.cwd(), isPackaged: false } }));
const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

it.each(['success', 'ffmpeg-diagnostic', 'invalid'])('reads the entire source duration from %s', async (mode) => {
  const root = await mkdtemp(join(tmpdir(), 'voicy-duration-'));
  roots.push(root);
  const video = join(root, 'video.mp4');
  await writeFile(video, 'video');
  const stderr = mode === 'invalid' ? 'Unknown input' : 'Duration: 00:01:02.02, start: 0.000000';
  const processes = {
    run: vi.fn(async () => {
      if (mode === 'ffmpeg-diagnostic')
        throw Object.assign(new Error('ffmpeg exits after inspection'), { diagnostic: stderr });
      return { stdout: '', stderr, exitCode: 0 };
    }),
  } as unknown as ProcessRunner;
  const service = new CharacterReplacementService(root, processes);
  if (mode === 'invalid') await expect(service.inspectVideo(video, defaultConfig)).rejects.toThrow('duration');
  else await expect(service.inspectVideo(video, defaultConfig)).resolves.toBe(62.02);
});

it.each([
  'finished',
  'running',
  'offline-output',
  'failed',
  'lost',
  'joined',
  'already-saved',
  'unconfirmed',
  'foreign',
  'missing',
  'changed',
])('resumes %s without regenerating saved clips or duplicating the submitted prompt', async (mode) => {
  const root = await mkdtemp(join(tmpdir(), 'voicy-resume-'));
  roots.push(root);
  const settings = {
    comfyPath: root,
    modelDirectory: join(root, 'models', 'ComfyUI'),
    outputDirectory: join(root, 'output'),
  };
  await mkdir(settings.outputDirectory);
  const request: CharacterReplacementRequest = {
    sourcePath: join(root, 'portrait.png'),
    targetPath: join(root, 'source.mp4'),
    startSeconds: 0,
    durationSeconds: 12,
    resolution: '736p',
    seed: 1,
    preview: false,
    includeHats: false,
    useSourceAudio: true,
  };
  await writeFile(request.sourcePath, 'portrait');
  await writeFile(request.targetPath, 'source');
  const saved = {
    outputPath: join(settings.outputDirectory, 'saved.mp4'),
    metadataPath: join(settings.outputDirectory, 'saved.json'),
    promptId: 'earlier',
    preview: false,
    startSeconds: 0,
    durationSeconds: 6,
  };
  await writeFile(saved.outputPath, 'saved-first-clip');
  await writeFile(
    saved.metadataPath,
    JSON.stringify({ ...request, durationSeconds: 6, actualDurationSeconds: 6, hasSourceAudio: true })
  );
  const id = '11111111-1111-4111-8111-111111111111';
  const segmentRequest = { ...request, startSeconds: 6, durationSeconds: 6 };
  const run: CharacterReplacementRun = {
    id: 'batch',
    state: 'error',
    stage: 'Render stopped',
    startedAt: Date.now() - 60000,
    updatedAt: Date.now(),
    elapsedSeconds: 60,
    percent: 48,
    segmentIndex: 2,
    segmentCount: 2,
    completedSeconds: 6,
    totalSeconds: 12,
    segments: [saved],
    request,
    pendingPromptId: mode === 'unconfirmed' ? undefined : 'owned',
    pendingSegmentId: mode === 'unconfirmed' ? id : undefined,
  };
  if (mode === 'missing') await rm(saved.outputPath);
  if (mode === 'changed')
    await writeFile(saved.metadataPath, JSON.stringify({ ...segmentRequest, seed: 99, actualDurationSeconds: 6 }));
  if (mode === 'offline-output') await writeFile(join(settings.outputDirectory, id + '.mp4'), 'native-finished-clip');
  const final = {
    outputPath: join(settings.outputDirectory, id + '-voicy.mp4'),
    metadataPath: join(settings.outputDirectory, id + '-voicy.json'),
    promptId: 'owned',
    preview: false,
    startSeconds: 6,
    durationSeconds: 6,
  };
  if (mode === 'joined' || mode === 'already-saved') {
    await writeFile(final.outputPath, 'saved-last-clip');
    await writeFile(
      final.metadataPath,
      JSON.stringify({ ...segmentRequest, actualDurationSeconds: 6, hasSourceAudio: true, id, promptId: 'owned' })
    );
    if (mode === 'joined') {
      run.segments.push(final);
      run.completedSeconds = 12;
      run.pendingPromptId = undefined;
    }
  }
  await writeFile(join(root, 'character-replacement-run.json'), JSON.stringify(run));
  await writeFile(
    join(settings.outputDirectory, id + '-pending.json'),
    JSON.stringify({
      id,
      promptId: run.pendingPromptId,
      state: mode === 'unconfirmed' ? 'submission-unconfirmed' : 'submitted',
      request: segmentRequest,
      workflowRevision: catalog.workflowRevision,
    })
  );
  const posts: string[] = [],
    preparations: number[] = [];
  let activeId = id,
    historyReads = 0;
  const registry = Object.fromEntries(
    Object.values(characterReplacementGraph(segmentRequest, id, 'image', 'video')).map((node) => [node.class_type, {}])
  );
  const transport: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (mode === 'joined' || mode === 'already-saved') throw new Error('Already saved output must not need ComfyUI');
    if (mode === 'offline-output') throw new TypeError('offline');
    if (init?.method === 'POST') posts.push(path);
    if (path === '/queue')
      return Response.json({ queue_running: mode === 'running' ? [[0, 'owned']] : [], queue_pending: [] });
    if (path === '/object_info') return Response.json(registry);
    if (path === '/upload/image') {
      const file = (init!.body as FormData).get('image') as File;
      return Response.json({ name: file.name, type: 'input', subfolder: 'voicy-character' });
    }
    if (path === '/prompt') {
      activeId = JSON.parse(String(init!.body)).client_id;
      return Response.json({ prompt_id: 'replacement' });
    }
    if (path.startsWith('/history/')) {
      historyReads++;
      if (path.endsWith('/owned') && mode === 'failed')
        return Response.json({ owned: { status: { status_str: 'error', completed: false } } });
      if (path.endsWith('/owned') && mode === 'lost') return Response.json({});
      if (mode === 'running' && historyReads < 3) return Response.json({});
      const promptId = path.split('/').pop()!;
      return Response.json({
        [promptId]: {
          status: { status_str: 'success', completed: true },
          prompt: [
            0,
            promptId,
            characterReplacementGraph(segmentRequest, activeId, 'image', 'video'),
            { client_id: mode === 'foreign' ? 'foreign' : activeId },
          ],
          outputs: {
            '67': {
              images: [{ filename: activeId + '.mp4', subfolder: 'voicy/character-replacement', type: 'output' }],
            },
          },
        },
      });
    }
    if (path === '/view') return new Response('finished-output');
    throw new Error('Unexpected request ' + path);
  };
  const processes = {
    run: vi.fn(async (options) => {
      if (options.category === 'prepare character video')
        preparations.push(Number(options.args[options.args.indexOf('-ss') + 1]));
      if (['prepare character video', 'align character clip', 'join character clips'].includes(options.category)) {
        const path = options.args.at(-1);
        await mkdir(join(path, '..'), { recursive: true });
        await writeFile(path, 'finished-video');
      }
      return { stdout: '', stderr: 'Duration: 00:00:06.00\nStream #0:1: Audio: aac', exitCode: 0 };
    }),
  } as unknown as ProcessRunner;
  const service = new CharacterReplacementService(root, processes, transport, () => ({ setPromptId() {}, close() {} }));
  await service.saveSettings(settings);
  vi.spyOn(service, 'getStatus').mockResolvedValue({
    settings,
    connected: true,
    ready: true,
    diagnostic: 'ready',
    models: [],
    missingNodes: [],
    workflowRevision: catalog.workflowRevision,
  });
  const execution = service.resume('batch', defaultConfig, {
    id: 'resume',
    signal: new AbortController().signal,
    update() {},
  });
  if (['unconfirmed', 'foreign', 'missing', 'changed'].includes(mode)) {
    await expect(execution).rejects.toThrow();
    expect(posts).toEqual([]);
    return;
  }
  const result = await execution;
  expect(await readFile(result.outputPath, 'utf8')).toBe('finished-video');
  expect(await readFile(saved.outputPath, 'utf8')).toBe('saved-first-clip');
  const restored = await new CharacterReplacementService(root).getProgress();
  expect(restored.run).toMatchObject({ id: 'batch', state: 'completed', completedSeconds: 12 });
  expect(restored.run!.segments).toHaveLength(2);
  expect(posts.filter((path) => path === '/prompt')).toHaveLength(['failed', 'lost'].includes(mode) ? 1 : 0);
  expect(posts).not.toContain('/interrupt');
  expect(preparations.every((start) => start === 6)).toBe(true);
  if (mode === 'joined' || mode === 'already-saved') expect(preparations).toEqual([]);
});
