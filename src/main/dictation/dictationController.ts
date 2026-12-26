import { randomUUID } from 'node:crypto';
import type { ConfigStore } from '../config/configStore';
import type { ModelManager } from '../models/modelManager';
import type { RecordingStore } from '../recordings/recordingStore';
import { DictationAudioStore } from '../recordings/dictationAudioStore';
import type { WhisperRuntimeManager } from '../runtime/whisperRuntimeManager';
import type { WindowManager } from '../windows/windowManager';
import type { AppConfig, DictationState, StreamingAudioPayload, TranscribeAudioPayload } from '../../shared/types';
import { LocalWhisperTranscriber } from '../transcription/localWhisperTranscriber';
import { FinalTextInserter } from '../insertion/pasteText';
import { cleanTranscript } from './textCleanup';

interface DictationSession {
  id: string;
  audio: DictationAudioStore;
  config: AppConfig;
  abort: AbortController;
  claimed: boolean;
  muted?: boolean;
}

export class DictationController {
  private state: DictationState = { status: 'idle' };
  private readonly local: LocalWhisperTranscriber;
  private readonly output = new FinalTextInserter();
  private sequence = 0;
  private session?: DictationSession;
  private readonly unsubscribeControls: () => void;

  constructor(
    private readonly configStore: ConfigStore,
    private readonly windows: WindowManager,
    models: ModelManager,
    runtime: WhisperRuntimeManager,
    private readonly recordings: RecordingStore
  ) {
    this.local = new LocalWhisperTranscriber(models, runtime);
    this.unsubscribeControls = configStore.onDictationControls((controls) => {
      if (controls.muted && this.session) {
        this.session.muted = true;
        this.stopRecording();
      }
      windows.sendDictationControls(controls);
    });
  }

  getSnapshot(): DictationState {
    return { ...this.state };
  }

  startRecording(): void {
    if (this.state.status === 'recording' || this.state.status === 'processing') return;
    const config = structuredClone(this.configStore.get());
    if (config.audio.muted) {
      this.setState({ status: 'idle', message: 'Microphone muted' });
      return;
    }
    const id = randomUUID();
    this.session = { id, audio: new DictationAudioStore(id), config, abort: new AbortController(), claimed: false };
    this.output.beginSession(id);
    this.setState({ status: 'recording', message: 'Listening — press Stop when finished', sessionId: id });
    this.windows.sendRecordingCommand({ action: 'start', sessionId: id });
  }

  stopRecording(): void {
    if (this.state.status !== 'recording' || !this.session) return;
    this.setState({ status: 'processing', message: 'Finishing recording', sessionId: this.session.id });
    this.windows.sendRecordingCommand({ action: 'stop', sessionId: this.session.id });
  }

  toggleRecording(): void {
    if (this.state.status === 'recording') this.stopRecording();
    else if (this.state.status === 'processing') this.cancelTranscription();
    else this.startRecording();
  }

  cancelTranscription(): void {
    if (this.state.status !== 'processing' || !this.session) return;
    const session = this.session;
    this.invalidate(session);
    this.setState({ status: 'idle', message: `Transcription cancelled. Audio kept in ${session.audio.folder}` });
  }

  setError(message: string, sessionId?: string): void {
    const session = this.session;
    if (!session) {
      if (!sessionId) this.setState({ status: 'error', message });
      return;
    }
    if (sessionId && sessionId !== session.id) return;
    if (this.state.status === 'recording') this.windows.sendRecordingCommand({ action: 'stop', sessionId: session.id });
    this.invalidate(session);
    this.setState({ status: 'error', message: `${message}. Audio kept in ${session.audio.folder}` });
  }

  finishWithoutAudio(sessionId?: string): void {
    if (!this.session || (sessionId && sessionId !== this.session.id)) return;
    this.invalidate(this.session);
    this.setState({ status: 'idle', message: 'No speech detected' });
  }

  async transcribeAndPaste(payload: TranscribeAudioPayload): Promise<string> {
    const session = this.session;
    if (this.state.status !== 'processing' || !session || payload.sessionId !== session.id || session.claimed)
      return '';
    session.claimed = true;
    const current = (): boolean => this.session === session && !session.abort.signal.aborted;
    try {
      const paths = await session.audio.finish();
      if (!current()) return '';
      const parts: string[] = [];
      for (const [index, path] of paths.entries()) {
        if (!current()) return '';
        this.setState({
          status: 'processing',
          sessionId: session.id,
          message: `Transcribing ${index + 1} of ${paths.length}`,
        });
        const raw = await this.local.transcribeFile(path, session.config, session.abort.signal);
        if (!current()) return '';
        parts.push(raw);
      }
      const text = cleanTranscript(parts.join(' '));
      if (!current()) return '';
      let historyFailed = false;
      if (text) {
        try {
          await this.recordings.saveTranscript(text);
        } catch {
          historyFailed = true;
        }
      }
      if (!current()) return '';
      await this.output.finishSession(session.id, text);
      if (!current()) return '';
      this.session = undefined;
      const message = historyFailed
        ? `Transcript copied, but history could not be saved. Audio kept in ${session.audio.folder}`
        : !text && paths.length
          ? `No speech detected. Audio kept in ${session.audio.folder}`
          : text
            ? 'Transcript copied'
            : 'No speech detected';
      this.setState({ status: 'idle', lastText: text, message });
      if (!historyFailed && (text || !paths.length)) await session.audio.discard().catch(() => undefined);
      return text;
    } catch (error) {
      if (!current()) return '';
      this.setError(error instanceof Error ? error.message : 'Transcription failed', session.id);
      throw error;
    }
  }

  async pushRecordingAudio(payload: StreamingAudioPayload): Promise<void> {
    const session = this.session;
    // Normal Stop flushes the tail. Mute closes input immediately for this session.
    if (!session || payload.sessionId !== session.id || session.claimed || session.muted) return;
    try {
      await session.audio.append(payload);
    } catch (error) {
      if (this.session === session)
        this.setError(error instanceof Error ? error.message : 'Could not save recording audio', session.id);
      throw error;
    }
  }

  dispose(): void {
    this.unsubscribeControls();
    if (this.session) this.invalidate(this.session);
  }

  private invalidate(session: DictationSession): void {
    session.abort.abort();
    this.output.cancelSession(session.id);
    this.session = undefined;
    void session.audio.finish().catch(() => undefined);
  }

  private setState(state: DictationState): void {
    this.state = { ...state, sequence: ++this.sequence };
    this.windows.sendState(this.state);
  }
}
