import type { ConfigStore } from '../config/configStore';
import type { ModelManager } from '../models/modelManager';
import type { RecordingStore } from '../recordings/recordingStore';
import type { WhisperRuntimeManager } from '../runtime/whisperRuntimeManager';
import type { WindowManager } from '../windows/windowManager';
import type { AppConfig, DictationState, StreamingAudioPayload, TranscribeAudioPayload } from '../../shared/types';
import { LocalWhisperTranscriber } from '../transcription/localWhisperTranscriber';
import {
  StreamingDictationTranscriber,
  type LiveTranscriptUpdate,
} from '../transcription/streamingDictationTranscriber';
import { LiveTextInserter } from '../insertion/pasteText';
import { cleanTranscript } from './textCleanup';
import { randomUUID } from 'node:crypto';

export class DictationController {
  private state: DictationState = { status: 'idle' };
  private readonly local: LocalWhisperTranscriber;
  private readonly streaming: StreamingDictationTranscriber;
  private readonly liveText = new LiveTextInserter();
  private transcriptionAttempt = 0;
  private sequence = 0;
  private activeSessionId?: string;
  private streamingConfigFingerprint = '';

  constructor(
    private readonly configStore: ConfigStore,
    private readonly windows: WindowManager,
    models: ModelManager,
    runtime: WhisperRuntimeManager,
    private readonly recordings: RecordingStore
  ) {
    this.local = new LocalWhisperTranscriber(models, runtime);
    this.streaming = new StreamingDictationTranscriber(models, runtime, (update) => this.handleLiveUpdate(update));
  }

  getSnapshot(): DictationState {
    return { ...this.state };
  }

  startRecording(): void {
    if (this.state.status === 'recording' || this.state.status === 'processing') return;
    if (this.configStore.get().audio.muted) {
      this.setState({ status: 'idle', message: 'Microphone muted' });
      return;
    }
    const sessionId = randomUUID();
    this.activeSessionId = sessionId;
    this.liveText.beginSession(sessionId);
    const config = this.configStore.get();
    this.setState({
      status: 'recording',
      message: config.local.streamingEnabled ? 'Loading live model' : 'Listening',
      sessionId,
      liveStatus: config.local.streamingEnabled ? 'warming' : 'disabled',
    });
    this.streaming.startSession(sessionId, config);
    this.windows.sendRecordingCommand({ action: 'start', sessionId });
  }

  stopRecording(): void {
    if (this.state.status !== 'recording') return;
    const sessionId = this.activeSessionId;
    if (!sessionId) return;
    this.setState({
      ...this.state,
      status: 'processing',
      message: this.configStore.get().local.accurateFinalPass
        ? 'Refining with final model'
        : 'Finalizing live transcript',
      sessionId,
    });
    this.windows.sendRecordingCommand({ action: 'stop', sessionId });
  }

  toggleRecording(): void {
    if (this.state.status === 'recording') this.stopRecording();
    else if (this.state.status === 'processing') this.cancelTranscription();
    else if (this.state.status === 'idle' || this.state.status === 'error') this.startRecording();
  }

  cancelTranscription(): void {
    if (this.state.status !== 'processing') return;
    this.transcriptionAttempt += 1;
    this.local.cancel();
    this.streaming.cancelSession(this.activeSessionId);
    void this.liveText.cancelSession(this.activeSessionId);
    this.setState({ status: 'idle', message: 'Transcription cancelled' });
    this.activeSessionId = undefined;
  }

  setError(message: string, sessionId?: string): void {
    if (sessionId && sessionId !== this.activeSessionId) return;
    this.streaming.cancelSession(sessionId ?? this.activeSessionId);
    void this.liveText.cancelSession(sessionId ?? this.activeSessionId);
    this.setState({ status: 'error', message });
    this.activeSessionId = undefined;
  }

  finishWithoutAudio(sessionId?: string): void {
    if (sessionId && sessionId !== this.activeSessionId) return;
    if (this.state.status === 'recording' || this.state.status === 'processing') {
      this.setState({ status: 'idle', message: 'No speech detected' });
      this.streaming.cancelSession(sessionId ?? this.activeSessionId);
      void this.liveText.cancelSession(sessionId ?? this.activeSessionId);
      this.activeSessionId = undefined;
    }
  }

  async transcribeAndPaste(payload: TranscribeAudioPayload): Promise<string> {
    if (this.state.status !== 'processing' || payload.sessionId !== this.activeSessionId) return '';
    const attempt = ++this.transcriptionAttempt;
    const config = this.configStore.get();
    this.setState({
      ...this.state,
      status: 'processing',
      message: config.local.accurateFinalPass ? `Refining with ${config.local.modelId}` : 'Finalizing live transcript',
    });
    try {
      const liveText = await this.streaming.finishSession(payload.sessionId, !config.local.accurateFinalPass);
      let text = liveText;
      let finalPassError: unknown;
      if (config.local.accurateFinalPass || !text) {
        try {
          const raw = await this.local.transcribe(payload, config);
          text = cleanTranscript(raw);
        } catch (error) {
          finalPassError = error;
        }
      }
      if (attempt !== this.transcriptionAttempt || payload.sessionId !== this.activeSessionId) return '';

      if (!text && finalPassError) throw finalPassError;

      await this.liveText.finishSession(payload.sessionId, text);

      if (text) {
        await this.recordings.saveTranscript(text);
      }

      this.setState({
        status: 'idle',
        lastText: text,
        message: finalPassError ? 'Final pass failed; used the live transcript' : undefined,
      });
      this.activeSessionId = undefined;
      return text;
    } catch (error) {
      await this.liveText.cancelSession(payload.sessionId);
      if (attempt !== this.transcriptionAttempt || payload.sessionId !== this.activeSessionId) return '';
      const message = error instanceof Error ? error.message : 'Transcription failed';
      this.setState({ status: 'error', message });
      throw error;
    }
  }

  pushStreamingAudio(payload: StreamingAudioPayload): void {
    if (this.state.status !== 'recording' || payload.sessionId !== this.activeSessionId) return;
    this.streaming.pushAudio(payload);
  }

  prepare(): void {
    const config = this.configStore.get();
    this.streamingConfigFingerprint = getStreamingFingerprint(config);
    void this.streaming.prepare(config).catch(() => undefined);
  }

  reconfigure(config: AppConfig): void {
    const fingerprint = getStreamingFingerprint(config);
    if (fingerprint === this.streamingConfigFingerprint) return;
    this.streamingConfigFingerprint = fingerprint;
    void this.streaming.reconfigure(config).catch(() => undefined);
  }

  dispose(): void {
    this.local.cancel();
    this.streaming.dispose();
    this.liveText.dispose();
  }

  private handleLiveUpdate(update: LiveTranscriptUpdate): void {
    if (this.state.status !== 'recording' || update.sessionId !== this.activeSessionId) return;
    void this.liveText.update(update.sessionId, update.text).catch(() => undefined);
    this.setState({
      ...this.state,
      status: 'recording',
      sessionId: update.sessionId,
      message: update.message ?? (update.status === 'ready' ? 'Listening' : this.state.message),
      partialText: update.text,
      liveStatus: update.status,
      liveLatencyMs: update.latencyMs ?? this.state.liveLatencyMs,
    });
  }

  private setState(state: DictationState): void {
    this.state = { ...state, sequence: ++this.sequence };
    this.windows.sendState(this.state);
  }
}

function getStreamingFingerprint(config: AppConfig): string {
  return JSON.stringify({
    outputMode: config.output.mode,
    liveModelId: config.local.liveModelId,
    streamingEnabled: config.local.streamingEnabled,
    whisperExecutablePath: config.local.whisperExecutablePath,
    language: config.local.language,
    threads: config.local.threads,
    useGpu: config.local.useGpu,
    flashAttention: config.local.flashAttention,
  });
}
