import { stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { AppConfig, LiveTranscriptionStatus, StreamingAudioPayload } from '../../shared/types';
import type { ModelManager } from '../models/modelManager';
import type { WhisperRuntimeManager } from '../runtime/whisperRuntimeManager';
import { cleanTranscript } from '../dictation/textCleanup';
import { StreamingWhisperServer, type StreamingWhisperServerOptions } from './streamingWhisperServer';

export interface LiveTranscriptUpdate {
  sessionId: string;
  text: string;
  status: LiveTranscriptionStatus;
  latencyMs?: number;
  message?: string;
}

interface LiveSession {
  id: string;
  config: AppConfig;
  options?: StreamingWhisperServerOptions;
  preparing: Promise<void>;
  failed: boolean;
  closed: boolean;
  abortController: AbortController;
  speechActive: boolean;
  noiseFloor: number;
  silenceSamples: number;
  preRoll: Float32Array[];
  preRollSamples: number;
  speech: Float32Array[];
  speechSamples: number;
  committedText: string;
  partialText: string;
  latestText: string;
  lastInferenceAt: number;
  pendingPartial?: Float32Array;
  pendingCommits: Float32Array[];
  draining?: Promise<void>;
}

const TARGET_SAMPLE_RATE = 16_000;
const PRE_ROLL_MS = 240;
const END_SILENCE_MS = 520;
const MIN_PARTIAL_AUDIO_MS = 520;
const MAX_SEGMENT_MS = 12_000;
const MIN_SPEECH_RMS = 0.0055;

export class StreamingDictationTranscriber {
  private readonly server = new StreamingWhisperServer();
  private session?: LiveSession;

  constructor(
    private readonly models: ModelManager,
    private readonly runtime: WhisperRuntimeManager,
    private readonly onUpdate: (update: LiveTranscriptUpdate) => void
  ) {}

  async prepare(config: AppConfig): Promise<void> {
    if (!config.local.streamingEnabled) return;
    const options = await this.resolveOptions(config);
    await this.server.prepare(options);
  }

  startSession(sessionId: string, config: AppConfig): void {
    this.session = undefined;
    if (!config.local.streamingEnabled) {
      this.onUpdate({ sessionId, text: '', status: 'disabled' });
      return;
    }

    const session = {} as LiveSession;
    Object.assign(session, {
      id: sessionId,
      config,
      failed: false,
      closed: false,
      abortController: new AbortController(),
      speechActive: false,
      noiseFloor: 0.002,
      silenceSamples: 0,
      preRoll: [],
      preRollSamples: 0,
      speech: [],
      speechSamples: 0,
      committedText: '',
      partialText: '',
      latestText: '',
      lastInferenceAt: 0,
      pendingCommits: [],
    });
    session.preparing = this.resolveOptions(config)
      .then(async (options) => {
        session.options = options;
        await this.server.prepare(options);
        if (!session.closed && this.session === session) {
          this.onUpdate({ sessionId, text: session.latestText, status: 'ready', message: 'Live model ready' });
          this.kick(session);
        }
      })
      .catch((error: unknown) => {
        session.failed = true;
        if (!session.closed && this.session === session) {
          this.onUpdate({
            sessionId,
            text: session.latestText,
            status: 'fallback',
            message: error instanceof Error ? error.message : 'Live transcription unavailable',
          });
        }
      });
    this.session = session;
    this.onUpdate({ sessionId, text: '', status: 'warming', message: 'Loading live model' });
  }

  pushAudio(payload: StreamingAudioPayload): void {
    const session = this.session;
    if (!session || session.id !== payload.sessionId || session.closed || session.failed) return;
    if (!Number.isFinite(payload.sampleRate) || payload.sampleRate < 8_000 || payload.sampleRate > 192_000) return;
    if (!payload.audio.byteLength || payload.audio.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0) return;

    const source = new Float32Array(payload.audio);
    const samples =
      payload.sampleRate === TARGET_SAMPLE_RATE
        ? new Float32Array(source)
        : resampleLinear(source, payload.sampleRate, TARGET_SAMPLE_RATE);
    if (!samples.length) return;
    this.processVad(session, samples);
  }

  async finishSession(sessionId: string, waitForLiveResult: boolean): Promise<string> {
    const session = this.session;
    if (!session || session.id !== sessionId) return '';
    if (session.speechSamples > 0) this.queueCommit(session, flatten(session.speech, session.speechSamples));
    session.speech = [];
    session.speechSamples = 0;
    session.speechActive = false;

    if (waitForLiveResult && !session.failed) {
      await session.preparing.catch(() => undefined);
      this.kick(session);
      await Promise.race([session.draining ?? Promise.resolve(), delay(60_000)]);
    }
    session.closed = true;
    session.abortController.abort();
    if (this.session === session) this.session = undefined;
    return cleanTranscript(session.latestText);
  }

  cancelSession(sessionId?: string): void {
    if (!this.session || (sessionId && this.session.id !== sessionId)) return;
    this.session.closed = true;
    this.session.abortController.abort();
    this.session = undefined;
  }

  async reconfigure(config: AppConfig): Promise<void> {
    this.cancelSession();
    await this.server.stop();
    if (config.local.streamingEnabled) await this.prepare(config);
  }

  dispose(): void {
    this.cancelSession();
    this.server.dispose();
  }

  private processVad(session: LiveSession, samples: Float32Array): void {
    const rms = calculateRms(samples);
    const speechThreshold = Math.max(MIN_SPEECH_RMS, session.noiseFloor * 2.6);
    const containsSpeech = rms >= speechThreshold;

    if (!session.speechActive) {
      if (!containsSpeech && rms < 0.04) session.noiseFloor = session.noiseFloor * 0.94 + rms * 0.06;
      this.pushPreRoll(session, samples);
      if (!containsSpeech) return;
      session.speechActive = true;
      session.silenceSamples = 0;
      session.speech = session.preRoll;
      session.speechSamples = session.preRollSamples;
      session.preRoll = [];
      session.preRollSamples = 0;
    } else {
      session.speech.push(samples);
      session.speechSamples += samples.length;
    }

    if (containsSpeech) session.silenceSamples = 0;
    else session.silenceSamples += samples.length;

    const speechMs = samplesToMs(session.speechSamples);
    const now = Date.now();
    if (speechMs >= MIN_PARTIAL_AUDIO_MS && now - session.lastInferenceAt >= session.config.local.partialIntervalMs) {
      session.lastInferenceAt = now;
      session.pendingPartial = flatten(session.speech, session.speechSamples);
      this.kick(session);
    }

    if (samplesToMs(session.silenceSamples) >= END_SILENCE_MS || speechMs >= MAX_SEGMENT_MS) {
      this.queueCommit(session, flatten(session.speech, session.speechSamples));
      session.speechActive = false;
      session.silenceSamples = 0;
      session.speech = [];
      session.speechSamples = 0;
      session.preRoll = [];
      session.preRollSamples = 0;
    }
  }

  private pushPreRoll(session: LiveSession, samples: Float32Array): void {
    session.preRoll.push(samples);
    session.preRollSamples += samples.length;
    const maxSamples = Math.round((TARGET_SAMPLE_RATE * PRE_ROLL_MS) / 1_000);
    while (session.preRollSamples > maxSamples && session.preRoll.length > 1) {
      const removed = session.preRoll.shift();
      if (removed) session.preRollSamples -= removed.length;
    }
  }

  private queueCommit(session: LiveSession, samples: Float32Array): void {
    if (samplesToMs(samples.length) < 180) return;
    session.pendingPartial = undefined;
    session.pendingCommits.push(samples);
    this.kick(session);
  }

  private kick(session: LiveSession): void {
    if (session.draining || session.failed || !session.options) return;
    const drain = this.drain(session).finally(() => {
      if (session.draining === drain) session.draining = undefined;
      if (!session.failed && (session.pendingCommits.length || session.pendingPartial)) this.kick(session);
    });
    session.draining = drain;
  }

  private async drain(session: LiveSession): Promise<void> {
    await session.preparing;
    while (!session.failed && (session.pendingCommits.length || session.pendingPartial)) {
      const commitSamples = session.pendingCommits.shift();
      const isCommit = Boolean(commitSamples);
      const samples = commitSamples ?? session.pendingPartial;
      if (!samples) return;
      if (!isCommit) session.pendingPartial = undefined;

      const startedAt = Date.now();
      try {
        if (!session.closed && this.session === session) {
          this.onUpdate({
            sessionId: session.id,
            text: session.latestText,
            status: 'transcribing',
            message: 'Updating live transcript',
          });
        }
        const raw = await this.server.transcribe(
          encodeWav16(samples),
          session.options!,
          session.abortController.signal
        );
        const text = cleanTranscript(raw);
        const latencyMs = Date.now() - startedAt;
        if (isCommit) {
          session.committedText = joinText(session.committedText, text);
          session.partialText = '';
        } else {
          session.partialText = text;
        }
        session.latestText = joinText(session.committedText, session.partialText);
        if (!session.closed && this.session === session) {
          this.onUpdate({ sessionId: session.id, text: session.latestText, status: 'ready', latencyMs });
        }
      } catch (error) {
        session.failed = true;
        session.pendingCommits = [];
        session.pendingPartial = undefined;
        if (!session.closed && this.session === session) {
          this.onUpdate({
            sessionId: session.id,
            text: session.latestText,
            status: 'fallback',
            message: error instanceof Error ? error.message : 'Live transcription failed',
          });
        }
      }
    }
  }

  private async resolveOptions(config: AppConfig): Promise<StreamingWhisperServerOptions> {
    const live = await this.models.getStatus(config.local.liveModelId);
    const final = live.downloaded ? live : await this.models.getStatus(config.local.modelId);
    if (!final.downloaded) {
      throw new Error(`Download the ${config.local.liveModelId} live model to enable partial transcription.`);
    }
    const executablePath = await this.resolveServerExecutable(config);
    return {
      executablePath,
      modelPath: final.path,
      language: config.local.language.trim() || 'auto',
      threads: config.local.threads,
      useGpu: config.local.useGpu,
      flashAttention: config.local.flashAttention,
      translate: config.output.mode === 'translateEnglish',
    };
  }

  private async resolveServerExecutable(config: AppConfig): Promise<string> {
    const customCli = config.local.whisperExecutablePath.trim();
    if (customCli) {
      const sibling = join(dirname(customCli), 'whisper-server.exe');
      if (await exists(sibling)) return sibling;
    }
    const bundled = this.runtime.getServerExecutablePath();
    if (await exists(bundled)) return bundled;
    throw new Error('Live transcription needs whisper-server.exe. Reinstall the whisper.cpp runtime from Settings.');
  }
}

export function calculateRms(samples: Float32Array): number {
  if (!samples.length) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

export function resampleLinear(samples: Float32Array, sourceRate: number, targetRate: number): Float32Array {
  if (!samples.length || sourceRate === targetRate) return new Float32Array(samples);
  const targetLength = Math.max(1, Math.round((samples.length * targetRate) / sourceRate));
  const result = new Float32Array(targetLength);
  const ratio = sourceRate / targetRate;
  for (let index = 0; index < targetLength; index += 1) {
    const position = index * ratio;
    const left = Math.min(samples.length - 1, Math.floor(position));
    const right = Math.min(samples.length - 1, left + 1);
    const mix = position - left;
    result[index] = samples[left] * (1 - mix) + samples[right] * mix;
  }
  return result;
}

export function encodeWav16(samples: Float32Array): Uint8Array {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, TARGET_SAMPLE_RATE, true);
  view.setUint32(28, TARGET_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (const sample of samples) {
    const value = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, value < 0 ? value * 0x8000 : value * 0x7fff, true);
    offset += 2;
  }
  return new Uint8Array(buffer);
}

function flatten(chunks: Float32Array[], length: number): Float32Array {
  const result = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function samplesToMs(samples: number): number {
  return (samples * 1_000) / TARGET_SAMPLE_RATE;
}

function joinText(left: string, right: string): string {
  return [left.trim(), right.trim()].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
}

function writeAscii(view: DataView, offset: number, value: string): void {
  for (let index = 0; index < value.length; index += 1) view.setUint8(offset + index, value.charCodeAt(index));
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
