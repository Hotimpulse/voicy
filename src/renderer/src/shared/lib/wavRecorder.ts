export class WavRecorder {
  private stream?: MediaStream;
  private desktopStream?: MediaStream;
  private context?: AudioContext;
  private processor?: ScriptProcessorNode;
  private chunks: Float32Array[] = [];
  private sampleRate = 48000;

  async start(deviceId: string, captureDesktop: boolean, onLevel?: (level: number) => void): Promise<void> {
    await this.reset();
    this.chunks = [];

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true
      });
      this.context = new AudioContext();
      await this.context.resume();
      this.sampleRate = this.context.sampleRate;
      const destination = this.context.createMediaStreamDestination();
      const micSource = this.context.createMediaStreamSource(this.stream);
      micSource.connect(destination);

      if (captureDesktop) {
        await this.connectDesktopAudio(destination);
      }

      const source = this.context.createMediaStreamSource(destination.stream);
      this.processor = this.context.createScriptProcessor(4096, 1, 1);

      this.processor.onaudioprocess = (event) => {
        const channel = event.inputBuffer.getChannelData(0);
        this.chunks.push(new Float32Array(channel));
        if (onLevel) {
          let sum = 0;
          for (const sample of channel) sum += sample * sample;
          onLevel(Math.min(1, Math.sqrt(sum / channel.length) * 7));
        }
      };

      source.connect(this.processor);
      this.processor.connect(this.context.destination);
    } catch (error) {
      await this.reset();
      throw error;
    }
  }

  async stop(): Promise<ArrayBuffer> {
    this.processor?.disconnect();
    this.processor = undefined;
    if (this.context && this.context.state !== "closed") await this.context.close();
    this.context = undefined;
    this.stopTracks();
    const samples = prepareDictationSamples(flatten(this.chunks), this.sampleRate);
    this.chunks = [];
    return encodeWav(samples, this.sampleRate);
  }

  private async reset(): Promise<void> {
    this.processor?.disconnect();
    this.processor = undefined;
    if (this.context && this.context.state !== "closed") await this.context.close().catch(() => undefined);
    this.context = undefined;
    this.stopTracks();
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
        audio: true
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

const FRAME_MS = 20;
const SILENCE_THRESHOLD_RMS = 0.006;
const LEADING_SILENCE_MS = 120;
const INTERNAL_SILENCE_MS = 350;

function prepareDictationSamples(samples: Float32Array, sampleRate: number): Float32Array {
  if (!samples.length) return samples;

  const frameSize = Math.max(1, Math.floor((sampleRate * FRAME_MS) / 1000));
  const maxLeadingSilence = Math.floor((sampleRate * LEADING_SILENCE_MS) / 1000);
  const maxInternalSilence = Math.floor((sampleRate * INTERNAL_SILENCE_MS) / 1000);
  const parts: Float32Array[] = [];
  let pendingSilenceStart = -1;
  let pendingSilenceEnd = -1;
  let hasSpeech = false;

  for (let start = 0; start < samples.length; start += frameSize) {
    const end = Math.min(samples.length, start + frameSize);
    if (isSilent(samples, start, end)) {
      if (pendingSilenceStart < 0) pendingSilenceStart = start;
      pendingSilenceEnd = end;
      continue;
    }

    if (pendingSilenceStart >= 0 && pendingSilenceEnd > pendingSilenceStart) {
      const silenceLength = pendingSilenceEnd - pendingSilenceStart;
      const keep = Math.min(silenceLength, hasSpeech ? maxInternalSilence : maxLeadingSilence);
      if (keep > 0) {
        parts.push(samples.slice(pendingSilenceEnd - keep, pendingSilenceEnd));
      }
      pendingSilenceStart = -1;
      pendingSilenceEnd = -1;
    }

    parts.push(samples.slice(start, end));
    hasSpeech = true;
  }

  return hasSpeech ? flatten(parts) : new Float32Array();
}

function isSilent(samples: Float32Array, start: number, end: number): boolean {
  let sum = 0;
  for (let index = start; index < end; index += 1) {
    sum += samples[index] * samples[index];
  }
  return Math.sqrt(sum / Math.max(1, end - start)) < SILENCE_THRESHOLD_RMS;
}

function flatten(chunks: Float32Array[]): Float32Array {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function encodeWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  writeString(view, 0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(view, 8, "WAVE");
  writeString(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (const sample of samples) {
    const value = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, value < 0 ? value * 0x8000 : value * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

function writeString(view: DataView, offset: number, value: string): void {
  for (let i = 0; i < value.length; i += 1) {
    view.setUint8(offset + i, value.charCodeAt(i));
  }
}
