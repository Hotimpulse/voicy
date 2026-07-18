import type { ConfigStore } from "../config/configStore";
import type { ModelManager } from "../models/modelManager";
import type { RecordingStore } from "../recordings/recordingStore";
import type { WhisperRuntimeManager } from "../runtime/whisperRuntimeManager";
import type { WindowManager } from "../windows/windowManager";
import type { DictationState, TranscribeAudioPayload } from "../../shared/types";
import { LocalWhisperTranscriber } from "../transcription/localWhisperTranscriber";
import { pasteTextIntoActiveWindow } from "../insertion/pasteText";
import { cleanTranscript } from "./textCleanup";
import { randomUUID } from "node:crypto";

export class DictationController {
  private state: DictationState = { status: "idle" };
  private readonly local: LocalWhisperTranscriber;
  private transcriptionAttempt = 0;
  private sequence = 0;
  private activeSessionId?: string;

  constructor(
    private readonly configStore: ConfigStore,
    private readonly windows: WindowManager,
    models: ModelManager,
    runtime: WhisperRuntimeManager,
    private readonly recordings: RecordingStore
  ) {
    this.local = new LocalWhisperTranscriber(models, runtime);
  }

  getSnapshot(): DictationState {
    return { ...this.state };
  }

  startRecording(): void {
    if (this.state.status === "recording" || this.state.status === "processing") return;
    if (this.configStore.get().audio.muted) {
      this.setState({ status: "idle", message: "Microphone muted" });
      return;
    }
    const sessionId = randomUUID();
    this.activeSessionId = sessionId;
    this.setState({ status: "recording", message: "Listening", sessionId });
    this.windows.sendRecordingCommand({ action: "start", sessionId });
  }

  stopRecording(): void {
    if (this.state.status !== "recording") return;
    const sessionId = this.activeSessionId;
    if (!sessionId) return;
    this.setState({ status: "processing", message: "Transcribing", sessionId });
    this.windows.sendRecordingCommand({ action: "stop", sessionId });
  }

  toggleRecording(): void {
    if (this.state.status === "recording") this.stopRecording();
    else if (this.state.status === "processing") this.cancelTranscription();
    else if (this.state.status === "idle" || this.state.status === "error") this.startRecording();
  }

  cancelTranscription(): void {
    if (this.state.status !== "processing") return;
    this.transcriptionAttempt += 1;
    this.local.cancel();
    this.setState({ status: "idle", message: "Transcription cancelled" });
    this.activeSessionId = undefined;
  }

  setError(message: string, sessionId?: string): void {
    if (sessionId && sessionId !== this.activeSessionId) return;
    this.setState({ status: "error", message });
    this.activeSessionId = undefined;
  }

  finishWithoutAudio(sessionId?: string): void {
    if (sessionId && sessionId !== this.activeSessionId) return;
    if (this.state.status === "recording" || this.state.status === "processing") {
      this.setState({ status: "idle", message: "No speech detected" });
      this.activeSessionId = undefined;
    }
  }

  async transcribeAndPaste(payload: TranscribeAudioPayload): Promise<string> {
    if (this.state.status !== "processing" || payload.sessionId !== this.activeSessionId) return "";
    const attempt = ++this.transcriptionAttempt;
    this.setState({ status: "processing", message: "Transcribing" });
    try {
      const config = this.configStore.get();
      const raw = await this.local.transcribe(payload, config);
      if (attempt !== this.transcriptionAttempt || payload.sessionId !== this.activeSessionId) return "";
      const text = cleanTranscript(raw);

      if (text) {
        await this.recordings.saveTranscript(text);
        await pasteTextIntoActiveWindow(text);
      }

      this.setState({ status: "idle", lastText: text });
      this.activeSessionId = undefined;
      return text;
    } catch (error) {
      if (attempt !== this.transcriptionAttempt || payload.sessionId !== this.activeSessionId) return "";
      const message = error instanceof Error ? error.message : "Transcription failed";
      this.setState({ status: "error", message });
      throw error;
    }
  }

  private setState(state: DictationState): void {
    this.state = { ...state, sequence: ++this.sequence };
    this.windows.sendState(this.state);
  }
}
