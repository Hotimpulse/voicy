import { app } from 'electron';
import { mkdir, open, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import type { StreamingAudioPayload } from '../../shared/types';

const SAMPLE_RATE = 16_000;
const SEGMENT_SAMPLES = 5 * 60 * SAMPLE_RATE;

/** Disk-backed PCM capture. Segment size bounds WAV/inference memory, never recording duration. */
export class DictationAudioStore {
  readonly folder: string;
  private queue: Promise<void> = Promise.resolve();
  private file?: FileHandle;
  private paths: string[] = [];
  private samples = 0;
  private ended = false;
  private sourceRate?: number;
  private sourceSamples = 0;
  private outputSamples = 0;
  private lastSample = 0;

  constructor(
    sessionId: string,
    root = join(app.getPath('userData'), 'recordings', 'audio'),
    private readonly segmentSamples = SEGMENT_SAMPLES
  ) {
    if (!/^[a-zA-Z0-9-]+$/.test(sessionId)) throw new Error('Invalid audio session');
    this.folder = join(root, sessionId);
  }

  append(payload: StreamingAudioPayload): Promise<void> {
    if (this.ended) return Promise.reject(new Error('Recording is already closed'));
    // Keep the queue rejected after an I/O failure: never deliver an incomplete recording as complete.
    this.queue = this.queue.then(async () => {
      await this.writePcm(this.resample(new Float32Array(payload.audio), payload.sampleRate));
    });
    return this.queue;
  }

  private async writePcm(pcm: Buffer): Promise<void> {
    const count = pcm.length / 2;
    let offset = 0;
    while (offset < count) {
      if (!this.file) {
        await mkdir(this.folder, { recursive: true });
        const path = join(this.folder, `${String(this.paths.length + 1).padStart(6, '0')}.wav`);
        this.file = await open(path, 'wx+');
        this.paths.push(path);
        this.samples = 0;
        await writeAll(this.file, wavHeader(0), 0);
      }
      const length = Math.min(count - offset, this.segmentSamples - this.samples);
      await writeAll(this.file, pcm.subarray(offset * 2, (offset + length) * 2), 44 + this.samples * 2);
      this.samples += length;
      offset += length;
      // Each acknowledged chunk is a playable WAV, including after an interrupted session.
      await writeAll(this.file, wavHeader(this.samples), 0);
      if (this.samples === this.segmentSamples) await this.closeFile();
    }
  }

  async finish(): Promise<string[]> {
    if (!this.ended) {
      this.ended = true;
      this.queue = this.queue.then(async () => {
        const remaining = this.sourceRate
          ? Math.ceil((this.sourceSamples * SAMPLE_RATE) / this.sourceRate) - this.outputSamples
          : 0;
        if (remaining > 0) {
          const pcm = Buffer.alloc(remaining * 2);
          for (let index = 0; index < remaining; index++) encodeSample(pcm, index, this.lastSample);
          this.outputSamples += remaining;
          await this.writePcm(pcm);
        }
      });
    }
    try {
      await this.queue;
    } finally {
      await this.closeFile();
    }
    return [...this.paths];
  }

  async discard(): Promise<void> {
    await this.finish();
    await rm(this.folder, { recursive: true, force: true });
  }

  private async closeFile(): Promise<void> {
    const file = this.file;
    this.file = undefined;
    await file?.close();
  }

  private resample(source: Float32Array, rate: number): Buffer {
    if (this.sourceRate && this.sourceRate !== rate) throw new Error('Audio sample rate changed during recording');
    this.sourceRate = rate;
    if (!source.length) return Buffer.alloc(0);
    const start = this.sourceSamples;
    const total = start + source.length;
    const pcm = Buffer.alloc(Math.ceil(((source.length + 2) * SAMPLE_RATE) / rate) * 2);
    let count = 0;
    // Carry the interpolation phase and last sample across chunks to avoid duration drift in long recordings.
    while (true) {
      const position = (this.outputSamples * rate) / SAMPLE_RATE;
      const left = Math.floor(position);
      const mix = position - left;
      if (left >= total || (mix > 0 && left + 1 >= total)) break;
      const a = left < start ? this.lastSample : source[left - start];
      const b = mix > 0 ? source[left + 1 - start] : a;
      if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error('Invalid audio sample');
      encodeSample(pcm, count++, a + (b - a) * mix);
      this.outputSamples++;
    }
    this.sourceSamples = total;
    this.lastSample = source[source.length - 1];
    return pcm.subarray(0, count * 2);
  }
}

function encodeSample(pcm: Buffer, index: number, sample: number): void {
  const value = Math.max(-1, Math.min(1, sample));
  pcm.writeInt16LE(Math.round(value * (value < 0 ? 0x8000 : 0x7fff)), index * 2);
}

async function writeAll(file: FileHandle, data: Buffer, position: number): Promise<void> {
  let offset = 0;
  while (offset < data.length) {
    const { bytesWritten } = await file.write(data, offset, data.length - offset, position + offset);
    if (!bytesWritten) throw new Error('Could not save recording audio');
    offset += bytesWritten;
  }
}

function wavHeader(samples: number): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples * 2, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(samples * 2, 40);
  return header;
}
