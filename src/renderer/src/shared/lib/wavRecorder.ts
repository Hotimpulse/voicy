export class WavRecorder {
  private stream?: MediaStream;
  private desktopStream?: MediaStream;
  private context?: AudioContext;
  private processor?: ScriptProcessorNode;
  private worklet?: AudioWorkletNode;
  private captureSource?: MediaStreamAudioSourceNode;
  private workletUrl?: string;
  private pending = new Set<Promise<void>>();
  private captureError?: unknown;
  private flushed?: () => void;
  private sampleRate = 48000;

  async start(
    deviceId: string,
    captureDesktop: boolean,
    onLevel?: (level: number) => void,
    onChunk?: (samples: Float32Array, sampleRate: number) => Promise<void>
  ): Promise<void> {
    await this.reset();
    this.captureError = undefined;

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true,
      });
      this.context = createLowLatencyContext();
      await this.context.resume();
      this.sampleRate = this.context.sampleRate;
      const destination = this.context.createMediaStreamDestination();
      const micSource = this.context.createMediaStreamSource(this.stream);
      micSource.connect(destination);

      if (captureDesktop) {
        await window.voicy.authorizeDesktopCapture();
        try {
          await this.connectDesktopAudio(destination);
        } finally {
          await window.voicy.releaseDesktopCapture();
        }
      }

      const source = this.context.createMediaStreamSource(destination.stream);
      this.captureSource = source;
      if (this.context.audioWorklet) {
        try {
          await this.connectAudioWorklet(source, onLevel, onChunk);
        } catch {
          // Packaged Chromium builds can reject an in-memory worklet module;
          // keep microphone capture usable with the proven fallback path.
          this.releaseAudioWorklet();
          this.connectScriptProcessor(source, onLevel, onChunk);
        }
      } else {
        this.connectScriptProcessor(source, onLevel, onChunk);
      }
    } catch (error) {
      await this.reset();
      throw error;
    }
  }

  async stop(): Promise<void> {
    try {
      if (this.worklet) {
        const worklet = this.worklet;
        await new Promise<void>((resolve, reject) => {
          const timeout = window.setTimeout(
            () => reject(new Error('Audio capture did not flush; saved audio was retained')),
            5000
          );
          this.flushed = () => {
            window.clearTimeout(timeout);
            resolve();
          };
          worklet.port.postMessage('flush');
        });
      }
    } finally {
      await this.reset();
      await Promise.all(this.pending);
      this.flushed = undefined;
    }
    if (this.captureError) throw this.captureError;
  }

  private acceptSamples(
    channel: Float32Array,
    onLevel?: (level: number) => void,
    onChunk?: (samples: Float32Array, sampleRate: number) => Promise<void>
  ): void {
    onLevel?.(calculateLevel(channel));
    if (!onChunk) return;
    const task = onChunk(channel, this.sampleRate).catch((error: unknown) => {
      this.captureError ??= error;
    });
    this.pending.add(task);
    void task.then(() => this.pending.delete(task));
  }

  private async reset(): Promise<void> {
    this.releaseAudioWorklet();
    this.captureSource?.disconnect();
    this.captureSource = undefined;
    this.processor?.disconnect();
    this.processor = undefined;
    if (this.context && this.context.state !== 'closed') await this.context.close().catch(() => undefined);
    this.context = undefined;
    this.stopTracks();
  }

  private releaseAudioWorklet(): void {
    this.worklet?.disconnect();
    this.worklet = undefined;
    if (this.workletUrl) URL.revokeObjectURL(this.workletUrl);
    this.workletUrl = undefined;
  }

  private async connectAudioWorklet(
    source: MediaStreamAudioSourceNode,
    onLevel?: (level: number) => void,
    onChunk?: (samples: Float32Array, sampleRate: number) => Promise<void>
  ): Promise<void> {
    if (!this.context) return;
    this.workletUrl = URL.createObjectURL(new Blob([CAPTURE_WORKLET_SOURCE], { type: 'text/javascript' }));
    await this.context.audioWorklet.addModule(this.workletUrl);
    this.worklet = new AudioWorkletNode(this.context, 'voicy-capture', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    this.worklet.port.onmessage = (event: MessageEvent<Float32Array | 'flushed'>) => {
      if (event.data === 'flushed') this.flushed?.();
      else this.acceptSamples(event.data, onLevel, onChunk);
    };
    source.connect(this.worklet);
    this.worklet.connect(this.context.destination);
  }

  private connectScriptProcessor(
    source: MediaStreamAudioSourceNode,
    onLevel?: (level: number) => void,
    onChunk?: (samples: Float32Array, sampleRate: number) => Promise<void>
  ): void {
    if (!this.context) return;
    this.processor = this.context.createScriptProcessor(2048, 1, 1);
    this.processor.onaudioprocess = (event) => {
      this.acceptSamples(new Float32Array(event.inputBuffer.getChannelData(0)), onLevel, onChunk);
    };
    source.connect(this.processor);
    this.processor.connect(this.context.destination);
  }

  private stopTracks(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.desktopStream?.getTracks().forEach((track) => track.stop());
    this.stream = undefined;
    this.desktopStream = undefined;
  }

  private async connectDesktopAudio(destination: MediaStreamAudioDestinationNode): Promise<void> {
    try {
      this.desktopStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
      });
      const desktopAudioTracks = this.desktopStream.getAudioTracks();
      if (!desktopAudioTracks.length || !this.context) return;
      const desktopAudioStream = new MediaStream(desktopAudioTracks);
      const desktopSource = this.context.createMediaStreamSource(desktopAudioStream);
      desktopSource.connect(destination);
    } catch {
      this.desktopStream = undefined;
    }
  }
}

const TARGET_SAMPLE_RATE = 16_000;

const CAPTURE_WORKLET_SOURCE = `
class VoicyCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.chunkSize = Math.max(128, Math.round(sampleRate * 0.04));
    this.chunk = new Float32Array(this.chunkSize);
    this.offset = 0;
    this.active = true;
    this.port.onmessage = (event) => {
      if (event.data !== 'flush') return;
      this.active = false;
      if (this.offset) this.port.postMessage(this.chunk.slice(0, this.offset));
      this.offset = 0;
      this.port.postMessage('flushed');
    };
  }

  process(inputs, outputs) {
    const input = inputs[0] && inputs[0][0];
    if (input && this.active) {
      let sourceOffset = 0;
      while (sourceOffset < input.length) {
        const count = Math.min(input.length - sourceOffset, this.chunkSize - this.offset);
        this.chunk.set(input.subarray(sourceOffset, sourceOffset + count), this.offset);
        this.offset += count;
        sourceOffset += count;
        if (this.offset === this.chunkSize) {
          const completed = this.chunk;
          this.port.postMessage(completed, [completed.buffer]);
          this.chunk = new Float32Array(this.chunkSize);
          this.offset = 0;
        }
      }
    }
    const output = outputs[0] && outputs[0][0];
    if (output) output.fill(0);
    return true;
  }
}
registerProcessor("voicy-capture", VoicyCaptureProcessor);
`;

function createLowLatencyContext(): AudioContext {
  try {
    return new AudioContext({ latencyHint: 'interactive', sampleRate: TARGET_SAMPLE_RATE });
  } catch {
    return new AudioContext({ latencyHint: 'interactive' });
  }
}

function calculateLevel(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.min(1, Math.sqrt(sum / Math.max(1, samples.length)) * 7);
}
