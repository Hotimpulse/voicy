import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, readFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CharacterReplacementService } from './characterReplacementService';
import { characterReplacementGraph, validateCharacterGraph } from './characterReplacementGraph';
import { validateCharacterReplacement, type CharacterReplacementRequest } from '../../shared/characterReplacement';
import { defaultConfig } from '../../shared/defaultConfig';
import type { ProcessRunner } from '../jobs/processRunner';
vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => process.cwd(), isPackaged: false } }));

const request: CharacterReplacementRequest = {
  sourcePath: 'C:\\picture.png',
  targetPath: 'C:\\video.mp4',
  startSeconds: 1,
  durationSeconds: 5,
  resolution: '576p',
  seed: 8,
  preview: false,
  includeHats: false,
  useSourceAudio: false,
};
const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});
const registry = () =>
  Object.fromEntries(
    Object.values(characterReplacementGraph(request, 'test', 'image.png', 'video.mp4')).map((node) => [
      node.class_type,
      {},
    ])
  );

describe('local character replacement', () => {
  it('rejects invalid limits before a local job starts', () => {
    expect(validateCharacterReplacement(request)).toEqual(request);
    for (const patch of [
      { seed: -1 },
      { seed: 1.5 },
      { durationSeconds: 0 },
      { durationSeconds: 3601 },
      { startSeconds: Infinity },
      { resolution: '1080p' },
      { preview: 'true' },
      { sourcePath: 'bad\0path' },
    ])
      expect(() => validateCharacterReplacement({ ...request, ...patch })).toThrow();
  });
  it('isolates checkpoint/output names between jobs, prunes masks and keeps original soundtrack assembly', () => {
    const graph = characterReplacementGraph({ ...request, preview: true }, 'unique', 'input/a.png', 'input/b.mp4');
    expect(graph['11'].inputs.resolution).toBe('480p');
    expect(graph['5'].inputs.frame_load_cap).toBe(72);
    expect(graph['26'].inputs.run_name).toBe('voicy-unique');
    expect(graph['67'].inputs).toMatchObject({
      filename: 'unique',
      audio_source: 'source',
      output_subfolder: 'voicy/character-replacement',
    });
    expect(graph['47']).toBeUndefined();
    expect(graph['42'].inputs.mask).toEqual(['39', 0]);
    expect(graph['72'].inputs.volume).toBe(-100);
    const guided = characterReplacementGraph(
      { ...request, useSourceAudio: true, includeHats: true },
      'another',
      'a',
      'b'
    );
    expect(guided['72']).toBeUndefined();
    expect(guided['68'].inputs.value).toBe(false);
    expect(guided['30'].inputs['ref_video_audios.ref_video_audio_0']).toEqual(['29', 12]);
    expect(guided['31'].inputs.source_audio).toEqual(['6', 0]);
    expect(guided['47']).toBeDefined();
  });
  it('reports a missing node or model rather than submitting an incompatible graph', () => {
    const graph = characterReplacementGraph(request, 'one', 'a', 'b');
    const info = registry();
    expect(() => validateCharacterGraph(graph, info)).not.toThrow();
    info.UNETLoader = { input: { required: { unet_name: [['other.safetensors']] } } } as any;
    expect(() => validateCharacterGraph(graph, info)).toThrow('cannot find');
    delete info.UNETLoader;
    expect(() => validateCharacterGraph(graph, info)).toThrow('missing UNETLoader');
  });
  it('keeps offline setup inspectable and refuses relative setup paths', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'voicy-character-'));
    roots.push(directory);
    const service = new CharacterReplacementService(directory, undefined, async () => {
      throw new Error('offline');
    });
    const status = await service.getStatus();
    expect(status.connected).toBe(false);
    expect(status.ready).toBe(false);
    expect(status.models).toHaveLength(7);
    await expect(service.saveSettings({ ...status.settings, modelDirectory: '../weights' })).rejects.toThrow(
      'absolute'
    );
  });
  it('keeps a failed render and saved clips visible after refresh and an app restart', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'voicy-character-'));
    roots.push(directory);
    const run = {
      id: 'crashed',
      state: 'error',
      stage: 'Stopped to protect system RAM',
      percent: 35,
      startedAt: Date.now() - 60000,
      updatedAt: Date.now(),
      elapsedSeconds: 60,
      completedSeconds: 6,
      totalSeconds: 60,
      segmentIndex: 2,
      segmentCount: 10,
      segments: [{ outputPath: 'G:\\saved-clip.mp4' }],
      error: 'ComfyUI exited while rendering.',
    };
    await writeFile(join(directory, 'character-replacement-run.json'), JSON.stringify(run));
    const service = new CharacterReplacementService(directory, undefined, async () => {
      throw new Error('offline');
    });
    expect((await service.getStatus()).run).toMatchObject(run);
    expect(
      (
        await new CharacterReplacementService(directory, undefined, async () => {
          throw new Error('offline');
        }).getStatus()
      ).run
    ).toMatchObject(run);
  });
  it('does not resubmit a render that survived a lost connection', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'voicy-character-'));
    roots.push(directory);
    await writeFile(
      join(directory, 'character-replacement-run.json'),
      JSON.stringify({
        id: 'previous',
        state: 'error',
        pendingPromptId: 'owned',
        error: 'Connection lost',
        segments: [],
      })
    );
    const transport = vi.fn(async (_input: string | URL | Request) =>
      Response.json({ queue_running: [[0, 'owned']], queue_pending: [] })
    );
    const service = new CharacterReplacementService(directory, undefined, transport);
    await expect(
      service.generate(request, defaultConfig, { id: 'new', signal: new AbortController().signal, update() {} })
    ).rejects.toThrow('previous render is still');
    expect(transport).toHaveBeenCalledTimes(1);
    expect(String(transport.mock.calls[0][0])).toContain('/queue');
  });
  it('recovers the earlier saved clip when the newest failed attempt has no output', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'voicy-character-'));
    roots.push(directory);
    const settings = {
      comfyPath: directory,
      modelDirectory: join(directory, 'models', 'ComfyUI'),
      outputDirectory: join(directory, 'Outputs', 'voicy'),
    };
    const old = '11111111-1111-4111-8111-111111111111',
      recent = '22222222-2222-4222-8222-222222222222';
    const clipRoot = join(directory, 'Outputs', 'h3_chains', 'voicy-' + old);
    await mkdir(join(clipRoot, '.h3', 'checkpoints'), { recursive: true });
    await mkdir(settings.outputDirectory, { recursive: true });
    const clip = join(clipRoot, 'saved.mp4');
    await writeFile(clip, 'saved-video');
    await writeFile(
      join(clipRoot, '.h3', 'checkpoints', 'clip_0001.json'),
      JSON.stringify({
        compatibility: { fps: 24 },
        segment: {
          segment: `h3_chains/voicy-${old}/saved.mp4`,
          delivered_frames: 144,
        },
      })
    );
    for (const id of [old, recent]) {
      const path = join(settings.outputDirectory, id + '-pending.json');
      await writeFile(path, JSON.stringify({ id, request: { ...request, durationSeconds: 60 } }));
      await utimes(path, id === old ? 10 : 20, id === old ? 10 : 20);
    }
    const service = new CharacterReplacementService(directory, undefined, async () => {
      throw new Error('offline');
    });
    await service.saveSettings(settings);
    const recovered = (await service.getStatus()).run!;
    expect(recovered).toMatchObject({ id: old, state: 'interrupted', completedSeconds: 6, totalSeconds: 60 });
    expect(recovered.segments[0].outputPath).toBe(clip);
  });
  it.each([
    'success',
    'guard-heartbeat-delay',
    'guard-error',
    'guard-stopped',
    'foreign',
    'cancel',
    'history-timeout',
    'history-body-timeout',
    'queue-timeout',
    'queue-body-timeout',
    'history-unavailable',
    'history-disconnected',
    'history-forbidden',
    'reconnect-cancel',
    'batch',
    'batch-failure',
  ] as const)('handles %s without accepting another job or interrupting the shared queue', async (mode) => {
    const directory = await mkdtemp(join(tmpdir(), 'voicy-character-'));
    roots.push(directory);
    const settings = {
      comfyPath: directory,
      modelDirectory: join(directory, 'models', 'ComfyUI'),
      outputDirectory: join(directory, 'output'),
    };
    const picture = join(directory, 'picture.png'),
      video = join(directory, 'source.mp4');
    await writeFile(picture, 'image');
    await writeFile(video, 'source');
    let submitted: any;
    const submissions: any[] = [];
    const calls: string[] = [];
    const cancellations: { path: string; body: unknown }[] = [];
    const controller = new AbortController();
    let historyReads = 0;
    const updates: string[] = [];
    let simulatedNow = Date.now();
    if (mode === 'history-disconnected') vi.spyOn(Date, 'now').mockImplementation(() => simulatedNow);
    const transport: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      calls.push(url.pathname);
      if (url.pathname === '/upload/image') {
        const form = init!.body as FormData;
        const file = form.get('image') as File;
        return Response.json({ name: file.name, subfolder: 'voicy-character', type: 'input' });
      }
      if (url.pathname === '/object_info') return Response.json(registry());
      if (url.pathname === '/system_stats')
        return Response.json({
          system: { comfyui_version: '0.46.0', argv: ['main.py', '--models-directory', settings.modelDirectory] },
        });
      if (url.pathname === '/queue' || url.pathname === '/interrupt') {
        if (init?.method !== 'POST') {
          if (mode === 'queue-timeout')
            throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
          if (mode === 'queue-body-timeout') {
            const response = Response.json({});
            vi.spyOn(response, 'json').mockRejectedValue(new DOMException('Timed out reading queue', 'TimeoutError'));
            return response;
          }
          return Response.json({ queue_running: [[0, 'owned']] });
        }
        cancellations.push({ path: url.pathname, body: JSON.parse(String(init?.body)) });
        return Response.json({});
      }
      if (url.pathname === '/prompt') {
        submitted = JSON.parse(String(init?.body));
        submissions.push(submitted);
        if (mode.startsWith('guard-')) {
          const state = mode === 'guard-error' ? 'error' : mode === 'guard-stopped' ? 'stopped' : 'running';
          await mkdir(join(directory, 'temp'), { recursive: true });
          await writeFile(
            join(directory, 'temp', 'voicy-character-engine.json'),
            JSON.stringify({ state, protected: state === 'running', updatedAt: Date.now() - 6000 })
          );
        }
        return Response.json({ prompt_id: 'owned' });
      }
      if (url.pathname === '/history/owned') {
        historyReads++;
        if (mode === 'batch-failure' && submissions.length === 2)
          return Response.json({
            owned: {
              status: { status_str: 'error', messages: [['execution_error', { exception_message: 'Out of memory' }]] },
            },
          });
        if (mode === 'history-disconnected') {
          simulatedNow += 5 * 60_000 + 1;
          throw new TypeError('fetch failed');
        }
        if (mode === 'history-forbidden') return new Response('forbidden', { status: 401 });
        if (mode === 'cancel') {
          controller.abort();
          throw new Error('cancelled');
        }
        if (historyReads === 1) {
          if (mode === 'history-timeout' || mode === 'reconnect-cancel')
            throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
          if (mode === 'history-body-timeout') {
            const response = Response.json({});
            vi.spyOn(response, 'json').mockRejectedValue(new DOMException('Timed out reading history', 'TimeoutError'));
            return response;
          }
          if (mode === 'history-unavailable') return new Response('busy', { status: 503 });
          if (['queue-timeout', 'queue-body-timeout', 'guard-heartbeat-delay'].includes(mode)) return Response.json({});
        }
        return Response.json({
          owned: {
            status: { completed: true, status_str: 'success' },
            prompt: [
              0,
              'owned',
              submitted.prompt,
              { client_id: mode === 'foreign' ? 'someone-else' : submitted.client_id },
            ],
            outputs: {
              '67': {
                images: [
                  {
                    filename: submitted.client_id + '.mp4',
                    subfolder: 'voicy/character-replacement',
                    type: 'output',
                  },
                ],
              },
            },
          },
        });
      }
      if (url.pathname === '/view') return new Response('generated-video');
      throw new Error('Unexpected request ' + url.pathname);
    };
    let preparedDuration = 5;
    const processes = {
      run: vi.fn(async (options) => {
        if (
          options.category === 'prepare character video' ||
          options.category === 'join character clips' ||
          options.category === 'align character clip'
        ) {
          const path = options.args.at(-1);
          await mkdir(join(path, '..'), { recursive: true });
          await writeFile(path, options.category === 'align character clip' ? 'generated-video' : 'trimmed');
          if (options.category === 'prepare character video')
            preparedDuration = Number(options.args[options.args.indexOf('-t') + 1]);
        }
        return {
          stdout: '',
          stderr: `Duration: 00:00:${String(preparedDuration).padStart(5, '0')}\nStream #0:1: Audio: aac`,
          exitCode: 0,
        };
      }),
    } as unknown as ProcessRunner;
    const service = new CharacterReplacementService(directory, processes, transport, () => ({
      setPromptId() {},
      close() {},
    }));
    await service.saveSettings(settings);
    expect((await service.getStatus()).connected).toBe(true);
    vi.spyOn(service, 'getStatus').mockResolvedValue({
      settings,
      connected: true,
      ready: true,
      diagnostic: 'ready',
      models: [],
      missingNodes: [],
      workflowRevision: 'test',
    });
    const execution = service.generate(
      {
        ...request,
        durationSeconds: mode.startsWith('batch') ? 60 : request.durationSeconds,
        sourcePath: picture,
        targetPath: video,
      },
      defaultConfig,
      {
        id: 'local',
        signal: controller.signal,
        update: (message) => {
          updates.push(message);
          if (mode === 'reconnect-cancel' && message.includes('Reconnecting')) controller.abort();
        },
      }
    );
    if (
      [
        'foreign',
        'cancel',
        'reconnect-cancel',
        'history-disconnected',
        'history-forbidden',
        'batch-failure',
        'guard-error',
        'guard-stopped',
      ].includes(mode)
    ) {
      const expected =
        mode === 'batch-failure'
          ? 'H3 generation failed'
          : mode === 'foreign'
            ? 'did not match'
            : mode === 'history-disconnected'
              ? 'unreachable for five minutes'
              : mode === 'history-forbidden'
                ? 'HTTP 401'
                : mode.startsWith('guard-')
                  ? 'protected ComfyUI process stopped'
                  : 'cancelled';
      await expect(execution).rejects.toThrow(expected);
      if (mode !== 'batch-failure') expect(calls).not.toContain('/view');
      expect(calls.filter((path) => path === '/prompt')).toHaveLength(mode === 'batch-failure' ? 2 : 1);
      expect(cancellations).toEqual(
        mode === 'cancel' || mode === 'reconnect-cancel'
          ? [
              { path: '/queue', body: { delete: ['owned'] } },
              { path: '/interrupt', body: { prompt_id: 'owned' } },
            ]
          : []
      );
      if (mode === 'batch-failure') {
        const saved = (await service.getProgress()).run!;
        expect(saved).toMatchObject({ state: 'error', completedSeconds: 6 });
        expect(saved.segments).toHaveLength(1);
        expect(await readFile(saved.segments[0].outputPath, 'utf8')).toBe('generated-video');
        const restored = await new CharacterReplacementService(directory, processes, transport).getProgress();
        expect(restored.run).toMatchObject({ state: 'error', completedSeconds: 6 });
      }
      if (mode === 'history-disconnected' || mode === 'history-forbidden') {
        const receipt = JSON.parse(
          await readFile(join(settings.outputDirectory, `${submitted.client_id}-pending.json`), 'utf8')
        );
        expect(receipt).toMatchObject({ promptId: 'owned', state: 'submitted' });
      }
      return;
    }
    const output = await execution;
    if (mode === 'batch') {
      expect(submissions).toHaveLength(10);
      expect(submissions.every((item) => item.prompt['5'].inputs.frame_load_cap <= 144)).toBe(true);
      expect(new Set(submissions.map((item) => item.client_id)).size).toBe(10);
      const preparations = vi
        .mocked(processes.run)
        .mock.calls.filter(([options]) => options.category === 'prepare character video');
      expect(preparations.map(([options]) => Number(options.args![options.args!.indexOf('-ss') + 1]))).toEqual([
        1, 7, 13, 19, 25, 31, 37, 43, 49, 55,
      ]);
      const joinCall = vi
        .mocked(processes.run)
        .mock.calls.find(([options]) => options.category === 'join character clips')![0];
      expect(joinCall.args).toEqual(expect.arrayContaining(['concat', '1:a:0', 'copy']));
      const progress = await service.getProgress();
      expect(progress.run).toMatchObject({ state: 'completed', percent: 100, completedSeconds: 60 });
      expect(progress.run!.segments).toHaveLength(10);
      for (const clip of progress.run!.segments)
        expect(await readFile(clip.outputPath, 'utf8')).toBe('generated-video');
      return;
    }
    expect(await readFile(output.outputPath, 'utf8')).toBe('generated-video');
    const metadata = JSON.parse(await readFile(output.metadataPath, 'utf8'));
    expect(metadata).toMatchObject({
      engine: 'Openjutsu / MiniMax H3',
      promptId: 'owned',
      startSeconds: 1,
      hasSourceAudio: true,
    });
    expect(calls.filter((path) => path === '/prompt')).toHaveLength(1);
    expect(cancellations).toEqual([]);
    if (mode === 'guard-heartbeat-delay') {
      expect(historyReads).toBe(2);
      expect((await service.getProgress()).memoryProtection?.protected).toBe(false);
      expect((await service.getProgress()).run?.state).toBe('completed');
    }
    if (mode.startsWith('history-')) expect(updates.some((message) => message.includes('Reconnecting'))).toBe(true);
    expect(processes.run).toHaveBeenCalledWith(
      expect.objectContaining({ args: expect.arrayContaining(['-ss', '1', '-t', '5']) })
    );
  });
});
