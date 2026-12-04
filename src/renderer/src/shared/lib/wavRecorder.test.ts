import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WavRecorder } from './wavRecorder';
import { runInNewContext } from 'node:vm';

class MockAudioContext {
  readonly sampleRate: number = 48_000;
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

  it('waits for acknowledged disk writes without retaining the whole recording in renderer memory', async () => {
    const recorder = new WavRecorder();
    let saved!: () => void;
    const save = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          saved = resolve;
        })
    );
    await recorder.start('', false, undefined, save);
    const context = (recorder as unknown as { context: MockAudioContext }).context;
    const processor = context.createScriptProcessor.mock.results[0].value as unknown as {
      onaudioprocess: (event: unknown) => void;
    };
    processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array([0.1, 0.2, 0.3]) } });
    let stopped = false;
    const pending = recorder.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    expect(save).toHaveBeenCalledOnce();
    expect('chunks' in recorder).toBe(false);
    saved();
    await pending;
  });

  it('reports storage failures at Stop instead of claiming that truncated audio is complete', async () => {
    const recorder = new WavRecorder();
    await recorder.start('', false, undefined, async () => {
      throw new Error('disk full');
    });
    const context = (recorder as unknown as { context: MockAudioContext }).context;
    const processor = context.createScriptProcessor.mock.results[0].value as unknown as {
      onaudioprocess: (event: unknown) => void;
    };
    processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array([0.1]) } });
    await expect(recorder.stop()).rejects.toThrow('disk full');
  });

  it('flushes the actual AudioWorklet final partial chunk before Stop finishes', async () => {
    let sourceReady = Promise.resolve('');
    let processor!: {
      process: (inputs: Float32Array[][], outputs: Float32Array[][]) => void;
      port: { postMessage: (data: unknown) => void; onmessage: (event: { data: unknown }) => void };
    };
    let node!: { port: { postMessage: (data: unknown) => void; onmessage?: (event: { data: unknown }) => void } };
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('URL', {
      createObjectURL: (blob: Blob) => {
        sourceReady = blob.text();
        return 'blob:capture';
      },
      revokeObjectURL: vi.fn(),
    });
    class WorkletContext extends MockAudioContext {
      readonly sampleRate = 16_000;
      readonly audioWorklet = {
        addModule: vi.fn(async () => {
          runInNewContext(await sourceReady, {
            sampleRate: 16_000,
            AudioWorkletProcessor: class {
              port = { postMessage: (data: unknown) => node.port.onmessage?.({ data }) };
            },
            registerProcessor: (_name: string, Processor: new () => typeof processor) => {
              processor = new Processor();
            },
          });
        }),
      };
    }
    vi.stubGlobal('AudioContext', WorkletContext);
    vi.stubGlobal(
      'AudioWorkletNode',
      class {
        port = { postMessage: (data: unknown) => processor.port.onmessage({ data }), onmessage: undefined };
        connect = vi.fn();
        disconnect = vi.fn();
        constructor() {
          node = this;
        }
      }
    );
    const chunks: number[][] = [];
    const recorder = new WavRecorder();
    await recorder.start('', false, undefined, async (samples) => {
      chunks.push(Array.from(samples));
    });
    // 768 samples produce one complete 640-sample chunk and one pending 128-sample tail.
    for (let index = 0; index < 6; index++)
      processor.process([[new Float32Array(128).fill(index)]], [[new Float32Array(128)]]);
    expect(chunks.map((chunk) => chunk.length)).toEqual([640]);
    await recorder.stop();
    expect(chunks.map((chunk) => chunk.length)).toEqual([640, 128]);
    expect(chunks.flat()).toEqual(Array.from({ length: 768 }, (_, index) => Math.floor(index / 128)));
  });
});
