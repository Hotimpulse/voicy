import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WavRecorder } from './wavRecorder';

class MockAudioContext {
  readonly sampleRate = 48_000;
  readonly state = 'running';
  readonly destination = {};
  readonly audioWorklet = {
    addModule: vi.fn().mockRejectedValue(new DOMException('The user aborted a request', 'AbortError')),
  };
  readonly createScriptProcessor = vi.fn(() => createAudioNode());

  async resume(): Promise<void> {}

  async close(): Promise<void> {}

  createMediaStreamDestination(): { stream: object } {
    return { stream: {} };
  }

  createMediaStreamSource(): ReturnType<typeof createAudioNode> {
    return createAudioNode();
  }
}

function createAudioNode(): { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> } {
  return { connect: vi.fn(), disconnect: vi.fn() };
}

function createStream(): { getTracks: () => Array<{ stop: ReturnType<typeof vi.fn> }> } {
  return { getTracks: () => [{ stop: vi.fn() }] };
}

describe('WavRecorder', () => {
  beforeEach(() => {
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => createStream()),
      },
    });
    vi.stubGlobal('AudioContext', MockAudioContext);
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => 'blob:voicy-capture'),
      revokeObjectURL: vi.fn(),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('falls back when loading the audio worklet is aborted', async () => {
    const recorder = new WavRecorder();

    await expect(recorder.start('', false)).resolves.toBeUndefined();

    const context = (recorder as unknown as { context: MockAudioContext }).context;
    expect(context.audioWorklet.addModule).toHaveBeenCalledOnce();
    expect(context.createScriptProcessor).toHaveBeenCalledOnce();

    await recorder.stop();
  });
});
