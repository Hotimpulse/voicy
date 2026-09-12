import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppConfig,
  AppConfigPatch,
  ChatTtsCredentialsStatus,
  ChatTtsStatus,
  DictationState,
  DownloadProgress,
  LmStudioModel,
  JobSnapshot,
  ModelStatus,
  MusicLoopOptions,
  MusicLoopProgress,
  MusicLoopResult,
  RecordingTextFile,
  RecordingCommand,
  RoughCutOptions,
  RoughCutAiSettings,
  RoughCutPlan,
  RoughCutProgress,
  RoughCutScriptItem,
  RoughCutResult,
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
} from '../shared/types';

const api = {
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
  pushDictationAudio: (payload: StreamingAudioPayload) => ipcRenderer.send('dictation:audio', payload),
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
  generateThumbnailFaces: (referenceDataUrl: string) =>
    ipcRenderer.invoke('thumbnail:generate-faces', referenceDataUrl) as Promise<ThumbnailLayer[]>,
  removeThumbnailBackground: (imageDataUrl: string) =>
    ipcRenderer.invoke('thumbnail:remove-background', imageDataUrl) as Promise<string>,
  installThumbnailRmbg: () => ipcRenderer.invoke('thumbnail:install-rmbg') as Promise<void>,
  getUpdateStatus: () => ipcRenderer.invoke('update:status') as Promise<UpdateStatus>,
  checkForUpdate: () => ipcRenderer.invoke('update:check') as Promise<UpdateStatus>,
  startUpdate: () => ipcRenderer.invoke('update:start') as Promise<UpdateStatus>,
  moveOverlayBy: (deltaX: number, deltaY: number) =>
    ipcRenderer.invoke('overlay:move-by', deltaX, deltaY) as Promise<void>,
  showAppMenu: () => ipcRenderer.invoke('app:show-context-menu') as Promise<void>,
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
