import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DictationController } from './dictationController';
import { ConfigStore } from '../config/configStore';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultConfig } from '../../shared/defaultConfig';
import type { LiveTranscriptUpdate } from '../transcription/streamingDictationTranscriber';

const fixture = vi.hoisted(() => ({
  userData: '',
  writeText: vi.fn(),
  run: vi.fn(),
  transcribe: vi.fn(),
  stores: [] as Array<{
    append: ReturnType<typeof vi.fn>;
    finish: ReturnType<typeof vi.fn>;
    discard: ReturnType<typeof vi.fn>;
    folder: string;
  }>,
  liveUpdate: undefined as ((update: LiveTranscriptUpdate) => void) | undefined,
}));

vi.mock('electron', () => ({ app: { getPath: () => fixture.userData }, clipboard: { writeText: fixture.writeText } }));
vi.mock('../jobs/processRunner', () => ({
  ProcessRunner: class {
    run = fixture.run;
  },
}));
vi.mock('../recordings/dictationAudioStore', () => ({
  DictationAudioStore: class {
    folder = 'saved-audio';
    append = vi.fn(async () => undefined);
    finish = vi.fn(async () => ['segment-1.wav']);
    discard = vi.fn(async () => undefined);
    constructor() {
      fixture.stores.push(this);
    }
  },
}));
vi.mock('../transcription/localWhisperTranscriber', () => ({
  LocalWhisperTranscriber: class {
    transcribeFile = fixture.transcribe;
    cancel = vi.fn();
  },
}));
vi.mock('../transcription/streamingDictationTranscriber', () => ({
  StreamingDictationTranscriber: class {
    constructor(_models: unknown, _runtime: unknown, update: (event: LiveTranscriptUpdate) => void) {
      fixture.liveUpdate = update;
    }
    startSession = vi.fn();
    finishSession = vi.fn(async () => 'partial words');
    cancelSession = vi.fn();
    dispose = vi.fn();
    prepare = vi.fn(async () => undefined);
    reconfigure = vi.fn(async () => undefined);
    pushAudio = vi.fn();
  },
}));

function setup(store?: ConfigStore) {
  const config = structuredClone(defaultConfig);
  const windows = { sendState: vi.fn(), sendRecordingCommand: vi.fn(), sendDictationControls: vi.fn() };
  const recordings = { saveTranscript: vi.fn(async () => undefined) };
  const controller = new DictationController(
    store ?? ({ get: () => config, onDictationControls: () => () => {} } as never),
    windows as never,
    {} as never,
    {} as never,
    recordings as never
  );
  return { controller, windows, config, recordings };
}

beforeEach(() => {
  vi.clearAllMocks();
  fixture.stores.length = 0;
  fixture.liveUpdate = undefined;
  fixture.run.mockImplementation(async (options: { category: string }) => ({
    stdout: options.category === 'text target detection' ? '1|101|7,101' : '',
    stderr: '',
    exitCode: 0,
  }));
  fixture.transcribe.mockResolvedValue('Complete final transcript.');
});

describe('stop-to-deliver dictation through the real text output path', () => {
  it('stops immediately on a Settings mute and ignores later samples even after unmuting', async ({
    onTestFinished,
  }) => {
    fixture.userData = await mkdtemp(join(tmpdir(), 'voicy-mute-'));
    onTestFinished(() => rm(fixture.userData, { recursive: true, force: true }));
    const store = new ConfigStore();
    const { controller, windows } = setup(store);
    controller.startRecording();
    const sessionId = controller.getSnapshot().sessionId!;
    const audio = { sessionId, sampleRate: 16000, audio: new Float32Array([0.1]).buffer };
    await controller.pushRecordingAudio(audio);
    const saving = store.patch({ key: 'audio', value: { muted: true } });
    const immediateState = controller.getSnapshot().status;
    await saving;
    expect(immediateState).toBe('processing');
    expect(windows.sendRecordingCommand).toHaveBeenLastCalledWith({ action: 'stop', sessionId });
    await controller.pushRecordingAudio(audio);
    await store.patch({ key: 'audio', value: { muted: false } });
    expect(windows.sendDictationControls.mock.calls).toEqual([
      [{ muted: true, activationMode: 'toggle' }],
      [{ muted: false, activationMode: 'toggle' }],
    ]);
    await controller.pushRecordingAudio(audio);
    expect(fixture.stores[0].append).toHaveBeenCalledOnce();
    expect(await controller.transcribeAndPaste({ sessionId })).toBe('Complete final transcript.');
    controller.startRecording();
    expect(controller.getSnapshot().status).toBe('recording');
    controller.dispose();
  });

  it('leaves fields and clipboard untouched during recording, then delivers the entire final text once', async () => {
    const { controller } = setup();
    controller.startRecording();
    const sessionId = controller.getSnapshot().sessionId!;
    fixture.liveUpdate?.({ sessionId, text: 'partial words', status: 'ready' });
    // Drain the real inserter's async target detection/update queue.
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(fixture.writeText, 'dictated words must not reach the clipboard while recording').not.toHaveBeenCalled();
    expect(fixture.run.mock.calls.filter(([options]) => options.category !== 'text target detection')).toHaveLength(0);
    expect(controller.getSnapshot().partialText).toBeUndefined();

    controller.stopRecording();
    await controller.transcribeAndPaste({ sessionId });
    expect(fixture.writeText.mock.calls).toEqual([['Complete final transcript.']]);
    expect(fixture.run.mock.calls.filter(([options]) => options.category === 'text insertion')).toHaveLength(1);
  });

  it('waits for every ordered segment, even with legacy live-only settings, and ignores duplicate finish calls', async () => {
    const { controller, config, recordings } = setup();
    config.local.accurateFinalPass = false;
    controller.startRecording();
    const sessionId = controller.getSnapshot().sessionId!;
    fixture.stores[0].finish.mockResolvedValue(['one.wav', 'two.wav', 'three.wav']);
    let finishLast!: (text: string) => void;
    fixture.transcribe
      .mockResolvedValueOnce('First part.')
      .mockResolvedValueOnce('Second part.')
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            finishLast = resolve;
          })
      );
    controller.stopRecording();
    const pending = controller.transcribeAndPaste({ sessionId });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(fixture.writeText).not.toHaveBeenCalled();
    expect(await controller.transcribeAndPaste({ sessionId })).toBe('');
    finishLast('Last part.');
    expect(await pending).toBe('First part. Second part. Last part.');
    expect(fixture.transcribe.mock.calls.map(([path]) => path)).toEqual(['one.wav', 'two.wav', 'three.wav']);
    expect(fixture.writeText.mock.calls).toEqual([['First part. Second part. Last part.']]);
    expect(recordings.saveTranscript).toHaveBeenCalledOnce();
    expect(await controller.transcribeAndPaste({ sessionId })).toBe('');
    expect(fixture.writeText).toHaveBeenCalledOnce();
  });

  it('accepts the final audio tail after Stop and stays recording across arbitrary elapsed time', async () => {
    vi.useFakeTimers();
    try {
      const { controller, windows } = setup();
      controller.startRecording();
      const sessionId = controller.getSnapshot().sessionId!;
      await vi.advanceTimersByTimeAsync(48 * 60 * 60_000);
      expect(controller.getSnapshot().status).toBe('recording');
      expect(windows.sendRecordingCommand).toHaveBeenCalledOnce();
      expect(await controller.transcribeAndPaste({ sessionId })).toBe('');
      controller.stopRecording();
      const payload = { sessionId, audio: new Float32Array([0.1]).buffer, sampleRate: 16000 };
      await controller.pushRecordingAudio(payload);
      expect(fixture.stores[0].append).toHaveBeenCalledWith(payload);
      expect(fixture.writeText).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('copies once without sending keyboard input when no editable control is focused', async () => {
    fixture.run.mockResolvedValue({ stdout: '0|101', stderr: '', exitCode: 0 });
    const { controller } = setup();
    controller.startRecording();
    const sessionId = controller.getSnapshot().sessionId!;
    controller.stopRecording();
    await controller.transcribeAndPaste({ sessionId });
    expect(fixture.writeText.mock.calls).toEqual([['Complete final transcript.']]);
    expect(fixture.run.mock.calls.map(([options]) => options.category)).toEqual(['text target detection']);
  });

  it('does not deliver a partial transcript when a later segment fails and keeps the audio', async () => {
    const { controller } = setup();
    controller.startRecording();
    const sessionId = controller.getSnapshot().sessionId!;
    fixture.stores[0].finish.mockResolvedValue(['one.wav', 'two.wav']);
    fixture.transcribe
      .mockResolvedValueOnce('Incomplete first part.')
      .mockRejectedValueOnce(new Error('engine failed'));
    controller.stopRecording();
    await expect(controller.transcribeAndPaste({ sessionId })).rejects.toThrow('engine failed');
    expect(fixture.writeText).not.toHaveBeenCalled();
    expect(fixture.stores[0].discard).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({
      status: 'error',
      message: expect.stringContaining('saved-audio'),
    });
  });

  it('rejects cancelled, stale-session transcription and stale error messages', async () => {
    let complete!: (text: string) => void;
    fixture.transcribe.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          complete = resolve;
        })
    );
    const { controller } = setup();
    controller.startRecording();
    const oldId = controller.getSnapshot().sessionId!;
    controller.stopRecording();
    const pending = controller.transcribeAndPaste({ sessionId: oldId });
    await new Promise<void>((resolve) => setImmediate(resolve));
    controller.cancelTranscription();
    controller.startRecording();
    const nextId = controller.getSnapshot().sessionId!;
    complete('Stale words.');
    expect(await pending).toBe('');
    controller.setError('old error', oldId);
    controller.finishWithoutAudio(oldId);
    await controller.pushRecordingAudio({ sessionId: oldId, audio: new ArrayBuffer(4), sampleRate: 16000 });
    expect(controller.getSnapshot()).toMatchObject({ status: 'recording', sessionId: nextId });
    expect(fixture.writeText).not.toHaveBeenCalled();
    expect(fixture.stores[0].discard).not.toHaveBeenCalled();
    expect(fixture.stores[1].append).not.toHaveBeenCalled();
  });

  it('prevents writes when cancellation happens during focus detection', async () => {
    let detected!: (result: { stdout: string }) => void;
    fixture.run.mockImplementationOnce(
      () =>
        new Promise<{ stdout: string }>((resolve) => {
          detected = resolve;
        })
    );
    const { controller } = setup();
    controller.startRecording();
    const sessionId = controller.getSnapshot().sessionId!;
    controller.stopRecording();
    const pending = controller.transcribeAndPaste({ sessionId });
    await new Promise<void>((resolve) => setImmediate(resolve));
    controller.cancelTranscription();
    detected({ stdout: '1|101|7,101' });
    expect(await pending).toBe('');
    expect(fixture.writeText).not.toHaveBeenCalled();
  });

  it('still delivers the complete transcript if history storage fails and retains its audio', async () => {
    const { controller, recordings } = setup();
    recordings.saveTranscript.mockRejectedValueOnce(new Error('disk full'));
    controller.startRecording();
    const sessionId = controller.getSnapshot().sessionId!;
    controller.stopRecording();
    await controller.transcribeAndPaste({ sessionId });
    expect(fixture.writeText.mock.calls).toEqual([['Complete final transcript.']]);
    expect(fixture.stores[0].discard).not.toHaveBeenCalled();
    expect(controller.getSnapshot().message).toContain('history could not be saved');
  });

  it('retains audio if the model finds no words instead of discarding potentially recoverable speech', async () => {
    const { controller } = setup();
    fixture.transcribe.mockResolvedValueOnce('');
    controller.startRecording();
    const sessionId = controller.getSnapshot().sessionId!;
    controller.stopRecording();
    await controller.transcribeAndPaste({ sessionId });
    expect(fixture.writeText).not.toHaveBeenCalled();
    expect(fixture.stores[0].discard).not.toHaveBeenCalled();
    expect(controller.getSnapshot().message).toContain('Audio kept');
  });

  it('reports a real storage failure immediately, stops capture and preserves already saved audio', async () => {
    const { controller, windows } = setup();
    controller.startRecording();
    const sessionId = controller.getSnapshot().sessionId!;
    fixture.stores[0].append.mockRejectedValueOnce(new Error('disk full'));
    await expect(
      controller.pushRecordingAudio({ sessionId, sampleRate: 16000, audio: new ArrayBuffer(4) })
    ).rejects.toThrow('disk full');
    expect(windows.sendRecordingCommand).toHaveBeenLastCalledWith({ action: 'stop', sessionId });
    expect(controller.getSnapshot()).toMatchObject({ status: 'error', message: expect.stringContaining('disk full') });
    expect(fixture.stores[0].discard).not.toHaveBeenCalled();
    expect(fixture.writeText).not.toHaveBeenCalled();
  });
});
