export type ActivationMode = "toggle" | "pushToTalk";

export type DictationStatus = "idle" | "recording" | "processing" | "error";

export type OutputMode = "transcribe" | "translateEnglish";

export type ChatTtsState = "disabled" | "connecting" | "loading" | "ready" | "speaking" | "error";

export interface ChatTtsStatus {
  state: ChatTtsState;
  message: string;
  connected: boolean;
  queueLength: number;
  lastMessage?: string;
  at: string;
}

export interface WhisperModel {
  id: string;
  label: string;
  disk: string;
  sha1: string;
  multilingual: boolean;
  quantized?: boolean;
  diarization?: boolean;
}

export interface AppConfig {
  schemaVersion: number;
  activationMode: ActivationMode;
  hotkey: string;
  summaries: {
    lmStudioBaseUrl: string;
    model: string;
  };
  output: {
    mode: OutputMode;
  };
  local: {
    modelId: string;
    whisperExecutablePath: string;
    language: string;
    threads: number;
    useGpu: boolean;
    flashAttention: boolean;
  };
  videoSubtitles: {
    ffmpegPath: string;
    outputDirectory: string;
    chunkMinutes: number;
    maxSubtitleChars: number;
  };
  roughCut: {
    outputDirectory: string;
    chunkMinutes: number;
    minPauseSeconds: number;
    keepPaddingSeconds: number;
    minClipSeconds: number;
    silenceThresholdDb: number;
    targetKeepPercent: number;
  };
  musicLoop: {
    outputDirectory: string;
    targetMinutes: number;
    targetSeconds: number;
    targetFrames: number;
    frameRate: number;
    fadeInSeconds: number;
    fadeOutSeconds: number;
    crossfadeSeconds: number;
  };
  chatTts: {
    enabled: boolean;
    relayUrl: string;
    relayToken: string;
    pythonPath: string;
    referenceAudioPath: string;
    referenceText: string;
    includeUsername: boolean;
    maxCharacters: number;
    speed: number;
  };
  audio: {
    deviceId: string;
    muted: boolean;
    captureDesktop: boolean;
  };
  overlay: {
    x?: number;
    y?: number;
    size: number;
  };
}

export type AppConfigSection = Exclude<keyof AppConfig, "schemaVersion">;

export type AppConfigPatch =
  | { key: "activationMode"; value: ActivationMode }
  | { key: "hotkey"; value: string }
  | { key: "summaries"; value: Partial<AppConfig["summaries"]> }
  | { key: "output"; value: Partial<AppConfig["output"]> }
  | { key: "local"; value: Partial<AppConfig["local"]> }
  | { key: "videoSubtitles"; value: Partial<AppConfig["videoSubtitles"]> }
  | { key: "roughCut"; value: Partial<AppConfig["roughCut"]> }
  | { key: "musicLoop"; value: Partial<AppConfig["musicLoop"]> }
  | { key: "chatTts"; value: Partial<AppConfig["chatTts"]> }
  | { key: "audio"; value: Partial<AppConfig["audio"]> }
  | { key: "overlay"; value: Partial<AppConfig["overlay"]> };

export interface ModelStatus {
  id: string;
  fileName: string;
  path: string;
  downloaded: boolean;
  sizeBytes?: number;
  sha1?: string;
  integrity: "missing" | "verifying" | "ready" | "corrupt";
}

export interface RuntimeStatus {
  downloaded: boolean;
  folder: string;
  executablePath: string;
}

export interface RecordingTextFile {
  id: string;
  name: string;
  path: string;
  createdAt: string;
  sizeBytes: number;
  summaryId?: string;
}

export interface LmStudioModel {
  id: string;
}

export interface DownloadProgress {
  modelId: string;
  receivedBytes: number;
  totalBytes?: number;
  percent?: number;
  state: "downloading" | "verifying" | "complete" | "error";
  message?: string;
}

export type JobState = "queued" | "running" | "completed" | "error" | "cancelled";

export interface JobSnapshot {
  id: string;
  feature: string;
  operation: string;
  state: JobState;
  status: string;
  progress?: number;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

export interface TranscribeAudioPayload {
  audio: ArrayBuffer;
  mimeType: string;
  sessionId: string;
}

export interface DictationState {
  status: DictationStatus;
  sessionId?: string;
  sequence?: number;
  message?: string;
  lastText?: string;
}

export interface RecordingCommand {
  action: "start" | "stop";
  sessionId: string;
}

export interface VideoSubtitleOptions {
  outputDirectory: string;
  chunkMinutes: number;
  maxSubtitleChars: number;
}

export interface VideoSubtitleProgress {
  stage: "extracting" | "transcribing" | "writing" | "complete" | "error";
  percent?: number;
  currentChunk?: number;
  totalChunks?: number;
  message: string;
}

export interface VideoSubtitleResult {
  videoPath: string;
  srtPath: string;
  txtPath: string;
  chunks: number;
}

export interface RoughCutOptions {
  outputDirectory: string;
  chunkMinutes: number;
  minPauseSeconds: number;
  keepPaddingSeconds: number;
  minClipSeconds: number;
  silenceThresholdDb: number;
  targetKeepPercent: number;
}

export interface RoughCutProgress {
  stage: "extracting" | "transcribing" | "analyzing" | "cutting" | "writing" | "complete" | "error";
  percent?: number;
  currentChunk?: number;
  totalChunks?: number;
  message: string;
}

export interface RoughCutSegment {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
  words?: RoughCutWordTiming[];
}

export interface RoughCutDecision {
  id: number;
  keep: boolean;
  reason: string;
  score: number;
}

export interface RoughCutBiteDecision {
  sourceId: number;
  startWord: number;
  endWord: number;
  score: number;
  reason: string;
}

export interface RoughCutRange {
  startMs: number;
  endMs: number;
}

export interface RoughCutWordTiming {
  index: number;
  word: string;
  startMs: number;
  endMs: number;
}

export interface RoughCutScriptItem {
  id: number;
  sourceId?: number;
  startWord?: number;
  endWord?: number;
  sourceText?: string;
  wordMap?: Record<string, RoughCutWordTiming>;
  startMs: number;
  endMs: number;
  text: string;
  selected: boolean;
  score: number;
  reason: string;
}

export interface RoughCutPlan {
  videoPath: string;
  chunks: number;
  durationMs: number;
  targetDurationMs: number;
  items: RoughCutScriptItem[];
}

export interface RoughCutResult {
  videoPath: string;
  outputPath: string;
  edlPath: string;
  transcriptPath: string;
  chunks: number;
  keptSegments: number;
  removedSegments: number;
  ranges: RoughCutRange[];
}

export interface MusicLoopOptions {
  outputDirectory: string;
  durationSeconds: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
  crossfadeSeconds: number;
}

export interface MusicLoopProgress {
  stage: "probing" | "looping" | "writing" | "complete" | "error";
  percent?: number;
  message: string;
}

export interface MusicLoopResult {
  audioPath: string;
  outputPath: string;
  durationSeconds: number;
  sourceDurationSeconds: number;
  copies: number;
  crossfadeSeconds: number;
}
