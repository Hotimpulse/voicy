import { contextBridge, ipcRenderer } from 'electron';
import type {
  CharacterReplacementSettings,
  CharacterReplacementStatus,
  CharacterReplacementRequest,
  CharacterReplacementResult,
} from '../shared/characterReplacement';
import type { ModelRepositoryLibrary } from '../shared/modelRepositories';
import type {
  FaceSwapModel,
  FaceSwapRequest,
  FaceSwapResult,
  FaceSwapSettings,
  FaceSwapStatus,
} from '../shared/faceSwap';
import type {
  AppConfig,
  AppConfigPatch,
  ChatTtsCredentialsStatus,
  ChatTtsStatus,
  DictationControls,
  DictationState,
  DownloadProgress,
  LmStudioModel,
  JobSnapshot,
  ModelStatus,
  MusicLoopOptions,
  MusicLoopProgress,
  MusicLoopResult,
  MediaDownloadInfo,
  MediaDownloadRequest,
  MediaDownloadHistoryEntry,
  MediaDownloadBatchResult,
  MediaDownloaderStatus,
  RecordingTextFile,
  RecordingCommand,
  RoughCutOptions,
  RoughCutAiSettings,
  RoughCutPlan,
  RoughCutProgress,
  RoughCutScriptItem,
  RoughCutResult,
  SaveVoiceVariantInput,
  RuntimeStatus,
  StreamingAudioPayload,
  TranscribeAudioPayload,
  VideoSubtitleOptions,
  VideoSubtitleProgress,
  VideoSubtitleResult,
  WhisperModel,
  ThumbnailCredentialsStatus,
  ThumbnailLayer,
  ThumbnailProject,
  UpdateStatus,
  VoiceVariant,
} from '../shared/types';
import type {
  SoundEffectsBatchRequest,
  SoundEffectsRequest,
  SoundEffectsRunResult,
  SoundEffectsSettings,
  SoundEffectsStatus,
} from '../shared/soundEffects';

const api = {
  getCharacterReplacementSettings: () =>
    ipcRenderer.invoke('character-replacement:settings') as Promise<CharacterReplacementSettings>,
  saveCharacterReplacementSettings: (value: CharacterReplacementSettings) =>
    ipcRenderer.invoke('character-replacement:save-settings', value) as Promise<CharacterReplacementSettings>,
  getCharacterReplacementStatus: () =>
    ipcRenderer.invoke('character-replacement:status') as Promise<CharacterReplacementStatus>,
  getCharacterReplacementProgress: () =>
    ipcRenderer.invoke('character-replacement:progress') as Promise<
      Pick<CharacterReplacementStatus, 'run' | 'memoryProtection'>
    >,
  installCharacterReplacement: () =>
    ipcRenderer.invoke('character-replacement:install') as Promise<CharacterReplacementStatus>,
  startCharacterReplacementEngine: () =>
    ipcRenderer.invoke('character-replacement:start') as Promise<CharacterReplacementStatus>,
  generateCharacterReplacement: (value: CharacterReplacementRequest) =>
    ipcRenderer.invoke('character-replacement:generate', value) as Promise<CharacterReplacementResult>,
  resumeCharacterReplacement: (runId: string) =>
    ipcRenderer.invoke('character-replacement:resume', runId) as Promise<CharacterReplacementResult>,
  getCharacterReplacementVideoDuration: (path: string) =>
    ipcRenderer.invoke('character-replacement:video-duration', path) as Promise<number>,
  pickCharacterReplacementFile: (kind: 'source' | 'target' | keyof CharacterReplacementSettings) =>
    ipcRenderer.invoke('character-replacement:pick', kind) as Promise<string>,
  listModelRepositories: () => ipcRenderer.invoke('model-repositories:list') as Promise<ModelRepositoryLibrary>,
  checkModelRepositories: (id?: string) =>
    ipcRenderer.invoke('model-repositories:check', id) as Promise<ModelRepositoryLibrary>,
  updateModelRepository: (id: string, revision: string) =>
    ipcRenderer.invoke('model-repositories:update', id, revision) as Promise<ModelRepositoryLibrary>,
  rollbackModelRepository: (id: string) =>
    ipcRenderer.invoke('model-repositories:rollback', id) as Promise<ModelRepositoryLibrary>,
  getFaceSwapSettings: () => ipcRenderer.invoke('face-swap:settings') as Promise<FaceSwapSettings>,
  saveFaceSwapSettings: (settings: FaceSwapSettings) =>
    ipcRenderer.invoke('face-swap:save-settings', settings) as Promise<FaceSwapSettings>,
  getFaceSwapStatus: () => ipcRenderer.invoke('face-swap:status') as Promise<FaceSwapStatus>,
  installFaceSwapModel: (model: FaceSwapModel) =>
    ipcRenderer.invoke('face-swap:install', model) as Promise<FaceSwapStatus>,
  generateFaceSwap: (request: FaceSwapRequest) =>
    ipcRenderer.invoke('face-swap:generate', request) as Promise<FaceSwapResult>,
  pickFaceSwapFile: (kind: 'source' | 'target' | 'root' | 'output') =>
    ipcRenderer.invoke('face-swap:pick', kind) as Promise<string>,
  getSoundEffectsStatus: () => ipcRenderer.invoke('sound-effects:status') as Promise<SoundEffectsStatus>,
  saveSoundEffectsSettings: (settings: Partial<SoundEffectsSettings>) =>
    ipcRenderer.invoke('sound-effects:save-settings', settings) as Promise<SoundEffectsSettings>,
  installSoundEffectsModel: (model: string) =>
    ipcRenderer.invoke('sound-effects:install', model) as Promise<SoundEffectsStatus>,
  generateSoundEffects: (request: SoundEffectsRequest) =>
    ipcRenderer.invoke('sound-effects:generate', request) as Promise<SoundEffectsRunResult>,
  runSoundEffectsBatch: (request: SoundEffectsBatchRequest) =>
    ipcRenderer.invoke('sound-effects:batch', request) as Promise<SoundEffectsRunResult>,
  pickSoundEffectsList: () => ipcRenderer.invoke('sound-effects:pick-list') as Promise<string>,
  pickSoundEffectsFolder: (purpose: 'root' | 'output') =>
    ipcRenderer.invoke('sound-effects:pick-folder', purpose) as Promise<string>,
  openSoundEffectsOutput: () => ipcRenderer.invoke('sound-effects:open-output') as Promise<string>,
  getDownloaderStatus: () => ipcRenderer.invoke('downloader:status') as Promise<MediaDownloaderStatus>,
  listDownloadHistory: () => ipcRenderer.invoke('downloader:history') as Promise<MediaDownloadHistoryEntry[]>,
  readDownloadClipboard: () => ipcRenderer.invoke('downloader:clipboard') as Promise<string>,
  inspectDownloadUrl: (url: string) => ipcRenderer.invoke('downloader:inspect', url) as Promise<MediaDownloadInfo>,
  prepareDownloadPreview: (url: string) => ipcRenderer.invoke('downloader:preview', url) as Promise<string>,
  releaseDownloadPreview: (path: string) => ipcRenderer.invoke('downloader:release-preview', path) as Promise<void>,
  downloadMedia: (request: MediaDownloadRequest) =>
    ipcRenderer.invoke('downloader:download', request) as Promise<MediaDownloadHistoryEntry>,
  downloadRecentMedia: (url: string, count: number) =>
    ipcRenderer.invoke('downloader:batch', url, count) as Promise<MediaDownloadBatchResult>,
  installDownloader: () => ipcRenderer.invoke('downloader:install') as Promise<MediaDownloaderStatus>,
  openDownloadFolder: () => ipcRenderer.invoke('downloader:open-folder') as Promise<string>,
  pickDownloadFolder: () => ipcRenderer.invoke('downloader:pick-folder') as Promise<string>,
  pickDownloaderExecutable: () => ipcRenderer.invoke('downloader:pick-executable') as Promise<string>,
  getConfig: () => ipcRenderer.invoke('config:get') as Promise<AppConfig>,
  patchConfig: (patch: AppConfigPatch) => ipcRenderer.invoke('config:patch', patch) as Promise<AppConfig>,
  listModels: () => ipcRenderer.invoke('models:list') as Promise<WhisperModel[]>,
  getModelStatus: (modelId: string) => ipcRenderer.invoke('models:status', modelId) as Promise<ModelStatus>,
  getModelFolder: () => ipcRenderer.invoke('models:folder') as Promise<string>,
  revealModelFolder: () => ipcRenderer.invoke('models:reveal-folder') as Promise<string>,
  openFolder: (path: string) => ipcRenderer.invoke('files:open-folder', path) as Promise<string>,
  showInFolder: (path: string) => ipcRenderer.invoke('files:show-in-folder', path) as Promise<string>,
  getMediaUrl: (path: string) => ipcRenderer.invoke('files:media-url', path) as Promise<string>,
  downloadModel: (modelId: string) => ipcRenderer.invoke('models:download', modelId) as Promise<ModelStatus>,
  getRuntimeStatus: () => ipcRenderer.invoke('runtime:status') as Promise<RuntimeStatus>,
  installRuntime: () => ipcRenderer.invoke('runtime:install') as Promise<RuntimeStatus>,
  revealRuntimeFolder: () => ipcRenderer.invoke('runtime:reveal-folder') as Promise<string>,
  pickWhisperExecutable: () => ipcRenderer.invoke('dialog:pick-executable') as Promise<string>,
  pickFfmpegExecutable: () => ipcRenderer.invoke('dialog:pick-ffmpeg') as Promise<string>,
  pickSubtitleVideoFile: () => ipcRenderer.invoke('dialog:pick-subtitle-video') as Promise<string>,
  pickRoughCutVideoFile: () => ipcRenderer.invoke('dialog:pick-rough-cut-video') as Promise<string>,
  pickRoughCutMediaFile: () => ipcRenderer.invoke('dialog:pick-rough-cut-media') as Promise<string>,
  pickAudioFile: () => ipcRenderer.invoke('dialog:pick-audio') as Promise<string>,
  pickVoiceReference: () => ipcRenderer.invoke('dialog:pick-voice-reference') as Promise<string>,
  pickPythonExecutable: () => ipcRenderer.invoke('dialog:pick-python') as Promise<string>,
  pickQwenCacheFolder: () => ipcRenderer.invoke('dialog:pick-qwen-cache') as Promise<string>,
  pickSubtitleOutputFolder: () => ipcRenderer.invoke('dialog:pick-output-folder') as Promise<string>,
  pickRoughCutOutputFolder: () => ipcRenderer.invoke('dialog:pick-rough-cut-output-folder') as Promise<string>,
  pickMusicOutputFolder: () => ipcRenderer.invoke('dialog:pick-music-output-folder') as Promise<string>,
  startDictation: () => ipcRenderer.invoke('dictation:start') as Promise<void>,
  getDictationState: () => ipcRenderer.invoke('dictation:state') as Promise<DictationState>,
  listJobs: () => ipcRenderer.invoke('jobs:list') as Promise<JobSnapshot[]>,
  cancelJob: (id: string) => ipcRenderer.invoke('jobs:cancel', id) as Promise<boolean>,
  stopDictation: () => ipcRenderer.invoke('dictation:stop') as Promise<void>,
  toggleDictation: () => ipcRenderer.invoke('dictation:toggle') as Promise<void>,
  authorizeDesktopCapture: () => ipcRenderer.invoke('media:authorize-desktop-capture') as Promise<void>,
  releaseDesktopCapture: () => ipcRenderer.invoke('media:release-desktop-capture') as Promise<void>,
  finishRecordingWithoutAudio: (sessionId?: string) =>
    ipcRenderer.invoke('dictation:no-audio', sessionId) as Promise<void>,
  reportRecordingError: (message: string, sessionId?: string) =>
    ipcRenderer.invoke('dictation:error', message, sessionId) as Promise<void>,
  pushDictationAudio: (payload: StreamingAudioPayload) =>
    ipcRenderer.invoke('dictation:audio', payload) as Promise<void>,
  transcribeAudio: (payload: TranscribeAudioPayload) =>
    ipcRenderer.invoke('dictation:transcribe', payload) as Promise<string>,
  listRecordings: () => ipcRenderer.invoke('recordings:list') as Promise<RecordingTextFile[]>,
  listAllRecordings: () => ipcRenderer.invoke('recordings:list-all') as Promise<RecordingTextFile[]>,
  copyRecording: (id: string) => ipcRenderer.invoke('recordings:copy', id) as Promise<string>,
  readRecording: (id: string) => ipcRenderer.invoke('recordings:read', id) as Promise<string>,
  writeRecording: (id: string, text: string) =>
    ipcRenderer.invoke('recordings:write', id, text) as Promise<RecordingTextFile>,
  renameRecording: (id: string, nextName: string) =>
    ipcRenderer.invoke('recordings:rename', id, nextName) as Promise<RecordingTextFile>,
  deleteRecording: (id: string) => ipcRenderer.invoke('recordings:delete', id) as Promise<void>,
  revealRecordingsFolder: () => ipcRenderer.invoke('recordings:reveal-folder') as Promise<string>,
  listSummaryModels: () => ipcRenderer.invoke('summaries:list-models') as Promise<LmStudioModel[]>,
  generateSummary: (recordingId: string) =>
    ipcRenderer.invoke('summaries:generate', recordingId) as Promise<{ file: RecordingTextFile; text: string }>,
  generateVideoSubtitles: (videoPath: string, options: VideoSubtitleOptions) =>
    ipcRenderer.invoke('video-subtitles:generate', videoPath, options) as Promise<VideoSubtitleResult>,
  revealGeneratedSubtitle: (path: string) => ipcRenderer.invoke('video-subtitles:reveal', path) as Promise<string>,
  generateRoughCut: (videoPath: string, options: RoughCutOptions) =>
    ipcRenderer.invoke('rough-cut:generate', videoPath, options) as Promise<RoughCutResult>,
  analyzeRoughCut: (videoPath: string, options: RoughCutOptions) =>
    ipcRenderer.invoke('rough-cut:analyze', videoPath, options) as Promise<RoughCutPlan>,
  renderApprovedRoughCut: (videoPath: string, options: RoughCutOptions, items: RoughCutScriptItem[]) =>
    ipcRenderer.invoke('rough-cut:render-approved', videoPath, options, items) as Promise<RoughCutResult>,
  autoSelectRoughCut: (items: RoughCutScriptItem[], options: RoughCutOptions, settings: RoughCutAiSettings) =>
    ipcRenderer.invoke('rough-cut:auto-select', items, options, settings) as Promise<RoughCutScriptItem[]>,
  exportRoughCutPreview: (previewPath: string, outputDirectory: string) =>
    ipcRenderer.invoke('rough-cut:export-preview', previewPath, outputDirectory) as Promise<string>,
  revealRoughCutFile: (path: string) => ipcRenderer.invoke('rough-cut:reveal', path) as Promise<string>,
  generateMusicLoop: (audioPath: string, options: MusicLoopOptions) =>
    ipcRenderer.invoke('music-loop:generate', audioPath, options) as Promise<MusicLoopResult>,
  revealGeneratedMusicLoop: (path: string) => ipcRenderer.invoke('music-loop:reveal', path) as Promise<string>,
  getChatTtsStatus: () => ipcRenderer.invoke('chat-tts:status') as Promise<ChatTtsStatus>,
  getChatTtsCredentialsStatus: () =>
    ipcRenderer.invoke('chat-tts:credentials-status') as Promise<ChatTtsCredentialsStatus>,
  saveChatTtsRelayToken: (token: string) =>
    ipcRenderer.invoke('chat-tts:save-relay-token', token) as Promise<ChatTtsCredentialsStatus>,
  testChatTtsVoice: (text?: string) => ipcRenderer.invoke('chat-tts:test-voice', text) as Promise<ChatTtsStatus>,
  exportChatTtsVoice: (text?: string) => ipcRenderer.invoke('chat-tts:export-voice', text) as Promise<string>,
  reconnectChatTts: () => ipcRenderer.invoke('chat-tts:reconnect') as Promise<void>,
  transcribeVoiceReference: (audioPath: string) =>
    ipcRenderer.invoke('chat-tts:transcribe-reference', audioPath) as Promise<string>,
  listVoiceVariants: () => ipcRenderer.invoke('chat-tts:list-voices') as Promise<VoiceVariant[]>,
  saveVoiceVariant: (input: SaveVoiceVariantInput) =>
    ipcRenderer.invoke('chat-tts:save-voice', input) as Promise<{ voice: VoiceVariant; config: AppConfig }>,
  loadVoiceVariant: (id: string) => ipcRenderer.invoke('chat-tts:load-voice', id) as Promise<AppConfig>,
  deleteVoiceVariant: (id: string) => ipcRenderer.invoke('chat-tts:delete-voice', id) as Promise<void>,
  listThumbnailProjects: () => ipcRenderer.invoke('thumbnail:list') as Promise<ThumbnailProject[]>,
  createThumbnailProject: () => ipcRenderer.invoke('thumbnail:create') as Promise<ThumbnailProject>,
  saveThumbnailProject: (project: ThumbnailProject) =>
    ipcRenderer.invoke('thumbnail:save', project) as Promise<ThumbnailProject>,
  deleteThumbnailProject: (id: string) => ipcRenderer.invoke('thumbnail:delete', id) as Promise<void>,
  getThumbnailCredentialsStatus: () =>
    ipcRenderer.invoke('thumbnail:credentials-status') as Promise<ThumbnailCredentialsStatus>,
  saveThumbnailOpenAiKey: (apiKey: string) =>
    ipcRenderer.invoke('thumbnail:save-openai-key', apiKey) as Promise<ThumbnailCredentialsStatus>,
  saveThumbnailHuggingFaceToken: (token: string) =>
    ipcRenderer.invoke('thumbnail:save-huggingface-token', token) as Promise<ThumbnailCredentialsStatus>,
  generateThumbnailTitles: (script: string, provider: 'local' | 'lm-studio') =>
    ipcRenderer.invoke('thumbnail:generate-titles', script, provider) as Promise<string[]>,
  generateThumbnailImage: (prompt: string, model: import('../shared/types').ThumbnailImageModel) =>
    ipcRenderer.invoke('thumbnail:generate-image', prompt, model) as Promise<ThumbnailLayer>,
  generateThumbnailFaces: (referenceDataUrl: string, model?: import('../shared/types').ThumbnailImageModel) =>
    ipcRenderer.invoke('thumbnail:generate-faces', referenceDataUrl, model) as Promise<ThumbnailLayer[]>,
  removeThumbnailBackground: (imageDataUrl: string) =>
    ipcRenderer.invoke('thumbnail:remove-background', imageDataUrl) as Promise<string>,
  installThumbnailRmbg: () => ipcRenderer.invoke('thumbnail:install-rmbg') as Promise<void>,
  getUpdateStatus: () => ipcRenderer.invoke('update:status') as Promise<UpdateStatus>,
  checkForUpdate: () => ipcRenderer.invoke('update:check') as Promise<UpdateStatus>,
  startUpdate: () => ipcRenderer.invoke('update:start') as Promise<UpdateStatus>,
  moveOverlayBy: (deltaX: number, deltaY: number) =>
    ipcRenderer.invoke('overlay:move-by', deltaX, deltaY) as Promise<void>,
  showAppMenu: () => ipcRenderer.invoke('app:show-context-menu') as Promise<void>,
  onDictationControls: (listener: (controls: DictationControls) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, controls: DictationControls) => listener(controls);
    ipcRenderer.on('dictation:controls', wrapped);
    return () => {
      ipcRenderer.removeListener('dictation:controls', wrapped);
    };
  },
  onDictationState: (listener: (state: DictationState) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, state: DictationState) => listener(state);
    ipcRenderer.on('dictation:state', wrapped);
    return () => {
      ipcRenderer.removeListener('dictation:state', wrapped);
    };
  },
  onRecordingCommand: (listener: (command: RecordingCommand) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, command: RecordingCommand) => listener(command);
    ipcRenderer.on('recording:command', wrapped);
    return () => {
      ipcRenderer.removeListener('recording:command', wrapped);
    };
  },
  onDownloadProgress: (listener: (progress: DownloadProgress) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, progress: DownloadProgress) => listener(progress);
    ipcRenderer.on('models:download-progress', wrapped);
    return () => {
      ipcRenderer.removeListener('models:download-progress', wrapped);
    };
  },
  onVideoSubtitleProgress: (listener: (progress: VideoSubtitleProgress) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, progress: VideoSubtitleProgress) => listener(progress);
    ipcRenderer.on('video-subtitles:progress', wrapped);
    return () => {
      ipcRenderer.removeListener('video-subtitles:progress', wrapped);
    };
  },
  onRoughCutProgress: (listener: (progress: RoughCutProgress) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, progress: RoughCutProgress) => listener(progress);
    ipcRenderer.on('rough-cut:progress', wrapped);
    return () => {
      ipcRenderer.removeListener('rough-cut:progress', wrapped);
    };
  },
  onMusicLoopProgress: (listener: (progress: MusicLoopProgress) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, progress: MusicLoopProgress) => listener(progress);
    ipcRenderer.on('music-loop:progress', wrapped);
    return () => {
      ipcRenderer.removeListener('music-loop:progress', wrapped);
    };
  },
  onChatTtsStatus: (listener: (status: ChatTtsStatus) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, status: ChatTtsStatus) => listener(status);
    ipcRenderer.on('chat-tts:status', wrapped);
    return () => {
      ipcRenderer.removeListener('chat-tts:status', wrapped);
    };
  },
  onJobUpdate: (listener: (job: JobSnapshot) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, job: JobSnapshot) => listener(job);
    ipcRenderer.on('jobs:update', wrapped);
    return () => {
      ipcRenderer.removeListener('jobs:update', wrapped);
    };
  },
  onAppNavigate: (listener: (route: string) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, route: string) => listener(route);
    ipcRenderer.on('app:navigate', wrapped);
    return () => {
      ipcRenderer.removeListener('app:navigate', wrapped);
    };
  },
  onUpdateStatus: (listener: (status: UpdateStatus) => void) => {
    const wrapped = (_: Electron.IpcRendererEvent, status: UpdateStatus) => listener(status);
    ipcRenderer.on('update:status', wrapped);
    return () => {
      ipcRenderer.removeListener('update:status', wrapped);
    };
  },
};

contextBridge.exposeInMainWorld('voicy', api);

export type VoicyApi = typeof api;
