export type ActivationMode = 'toggle' | 'pushToTalk';

export type DictationStatus = 'idle' | 'recording' | 'processing' | 'error';

export type OutputMode = 'transcribe' | 'translateEnglish';

export type ChatTtsState = 'disabled' | 'connecting' | 'loading' | 'ready' | 'speaking' | 'error';

export type ChatTtsEngine = 'f5' | 'qwen-custom';

export interface ChatTtsStatus {
  state: ChatTtsState;
  message: string;
  connected: boolean;
  queueLength: number;
  lastMessage?: string;
  at: string;
}

export interface ChatTtsCredentialsStatus {
  hasRelayToken: boolean;
}

export interface VoiceVariant {
  id: string;
  name: string;
  audioPath: string;
  referenceText: string;
  speed: number;
  createdAt: string;
  updatedAt: string;
}

export interface SaveVoiceVariantInput {
  id?: string;
  name: string;
  audioPath: string;
  referenceText: string;
  speed: number;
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
    liveModelId: string;
    streamingEnabled: boolean;
    accurateFinalPass: boolean;
    partialIntervalMs: number;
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
  downloader: {
    outputDirectory: string;
    ytDlpPath: string;
    preferredVideoHeight: number;
    preferredAudioBitrate: number;
  };
  chatTts: {
    enabled: boolean;
    engine: ChatTtsEngine;
    relayUrl: string;
    pythonPath: string;
    qwenPythonPath: string;
    qwenCachePath: string;
    qwenSpeaker: string;
    qwenLanguage: string;
    qwenInstruction: string;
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

export interface DictationControls {
  muted: boolean;
  activationMode: ActivationMode;
}

export type AppConfigSection = Exclude<keyof AppConfig, 'schemaVersion'>;

export type AppConfigPatch =
  | { key: 'activationMode'; value: ActivationMode }
  | { key: 'hotkey'; value: string }
  | { key: 'summaries'; value: Partial<AppConfig['summaries']> }
  | { key: 'output'; value: Partial<AppConfig['output']> }
  | { key: 'local'; value: Partial<AppConfig['local']> }
  | { key: 'videoSubtitles'; value: Partial<AppConfig['videoSubtitles']> }
  | { key: 'roughCut'; value: Partial<AppConfig['roughCut']> }
  | { key: 'musicLoop'; value: Partial<AppConfig['musicLoop']> }
  | { key: 'downloader'; value: Partial<AppConfig['downloader']> }
  | { key: 'chatTts'; value: Partial<AppConfig['chatTts']> }
  | { key: 'audio'; value: Partial<AppConfig['audio']> }
  | { key: 'overlay'; value: Partial<AppConfig['overlay']> };

export interface ModelStatus {
  id: string;
  fileName: string;
  path: string;
  downloaded: boolean;
  sizeBytes?: number;
  sha1?: string;
  integrity: 'missing' | 'verifying' | 'ready' | 'corrupt';
}

export interface RuntimeStatus {
  downloaded: boolean;
  folder: string;
  executablePath: string;
  serverExecutablePath: string;
  streamingAvailable: boolean;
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
  state: 'downloading' | 'verifying' | 'complete' | 'error';
  message?: string;
}

export type JobState = 'queued' | 'running' | 'completed' | 'error' | 'cancelled';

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
  sessionId: string;
}

export interface StreamingAudioPayload {
  audio: ArrayBuffer;
  sampleRate: number;
  sessionId: string;
}

export type LiveTranscriptionStatus = 'disabled' | 'warming' | 'ready' | 'transcribing' | 'fallback';

export interface DictationState {
  status: DictationStatus;
  sessionId?: string;
  sequence?: number;
  message?: string;
  lastText?: string;
  partialText?: string;
  liveStatus?: LiveTranscriptionStatus;
  liveLatencyMs?: number;
}

export interface RecordingCommand {
  action: 'start' | 'stop';
  sessionId: string;
}

export interface VideoSubtitleOptions {
  outputDirectory: string;
  chunkMinutes: number;
  maxSubtitleChars: number;
}

export interface VideoSubtitleProgress {
  stage: 'extracting' | 'transcribing' | 'writing' | 'complete' | 'error';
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

export type RoughCutMediaKind = 'video' | 'audio';

export type RoughCutAiProvider = 'lm-studio' | 'openai';

export type RoughCutReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type RoughCutEditorAgent = 'tight-cut' | 'story-editor' | 'gentle-cleanup';

/**
 * Kept request-scoped on purpose: the renderer supplies the OpenAI key only
 * for an auto-selection request and the app never writes it to config.json.
 */
export interface RoughCutAiSettings {
  provider: RoughCutAiProvider;
  model: string;
  baseUrl: string;
  apiKey?: string;
  reasoningEffort: RoughCutReasoningEffort;
  agent: RoughCutEditorAgent;
}

export interface RoughCutProgress {
  stage: 'extracting' | 'transcribing' | 'analyzing' | 'cutting' | 'writing' | 'complete' | 'error';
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
  mediaKind: RoughCutMediaKind;
  chunks: number;
  durationMs: number;
  targetDurationMs: number;
  items: RoughCutScriptItem[];
}

export interface RoughCutResult {
  videoPath: string;
  mediaKind: RoughCutMediaKind;
  outputPath: string;
  /** The review render. It only becomes an export once the user confirms it. */
  previewPath: string;
  finalPath?: string;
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
  stage: 'probing' | 'looping' | 'writing' | 'complete' | 'error';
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

export interface MediaDownloadFormat {
  id: string;
  extension: string;
  height: number;
  fps: number;
  bitrate: number;
  sizeBytes?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  codec: string;
  language?: string;
}

export interface MediaDownloadInfo {
  url: string;
  title: string;
  uploader: string;
  durationSeconds: number;
  thumbnail?: string;
  videoFormats: MediaDownloadFormat[];
  audioFormats: MediaDownloadFormat[];
}

export interface MediaDownloadRequest {
  url: string;
  videoFormatId?: string;
  audioFormatId?: string;
  clip?: { startSeconds: number; endSeconds: number };
}

export type MediaDownloadMode = 'video-audio' | 'video-only' | 'audio-only';

export interface MediaDownloadHistoryEntry {
  id: string;
  title: string;
  url: string;
  filePath: string;
  mode: MediaDownloadMode;
  createdAt: string;
  sizeBytes: number;
  clip?: MediaDownloadRequest['clip'];
}

export interface MediaDownloadBatchResult {
  completed: MediaDownloadHistoryEntry[];
  failed: { title: string; message: string }[];
}

export interface MediaDownloaderStatus {
  enginePath: string;
  engineVersion?: string;
  ffmpegAvailable: boolean;
  javascriptRuntime?: string;
  outputDirectory: string;
}

export type ThumbnailLayerKind = 'background' | 'image' | 'face' | 'text' | 'arrow';

export type ThumbnailImageModel = 'gpt-image-2' | 'qwen-image-2.1-int8' | 'minimax-h3-image-int8';
export interface ThumbnailLayer {
  id: string;
  kind: ThumbnailLayerKind;
  name: string;
  visible: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  arrowStyle?: 'curved' | 'straight' | 'loop' | 'burst';
  scale?: number;
  flipX?: boolean;
  flipY?: boolean;
  text?: string;
  color?: string;
  fontFamily?: string;
  imageDataUrl?: string;
  generation?: { model: ThumbnailImageModel; prompt: string; createdAt: string };
}

export interface ThumbnailProject {
  id: string;
  name: string;
  width: number;
  height: number;
  script: string;
  imageModel?: ThumbnailImageModel;
  titleProvider?: 'local' | 'lm-studio';
  titles: string[];
  selectedTitle?: string;
  layers: ThumbnailLayer[];
  createdAt: string;
  updatedAt: string;
}

export interface ThumbnailCredentialsStatus {
  hasOpenAiKey: boolean;
  hasHuggingFaceToken: boolean;
}

export type UpdateState = 'checking' | 'current' | 'available' | 'updating' | 'error';

export interface UpdateStatus {
  state: UpdateState;
  currentVersion: string;
  latestVersion?: string;
  latestDate?: string;
  progress?: number;
  message: string;
}
