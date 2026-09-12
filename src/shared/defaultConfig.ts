import type { AppConfig } from './types';

export const defaultConfig: AppConfig = {
  schemaVersion: 13,
  activationMode: 'toggle',
  hotkey: 'CommandOrControl+Shift+Space',
  summaries: {
    lmStudioBaseUrl: 'http://localhost:1234/v1',
    model: '',
  },
  output: {
    mode: 'transcribe',
  },
  local: {
    modelId: 'medium',
    liveModelId: 'base',
    streamingEnabled: true,
    accurateFinalPass: true,
    partialIntervalMs: 450,
    whisperExecutablePath: '',
    language: 'auto',
    threads: 8,
    useGpu: true,
    flashAttention: true,
  },
  videoSubtitles: {
    ffmpegPath: 'ffmpeg',
    outputDirectory: '',
    chunkMinutes: 15,
    maxSubtitleChars: 42,
  },
  roughCut: {
    outputDirectory: '',
    chunkMinutes: 5,
    minPauseSeconds: 0.65,
    keepPaddingSeconds: 0.18,
    minClipSeconds: 0.9,
    silenceThresholdDb: -35,
    targetKeepPercent: 22,
  },
  musicLoop: {
    outputDirectory: '',
    targetMinutes: 13,
    targetSeconds: 48,
    targetFrames: 24,
    frameRate: 30,
    fadeInSeconds: 1.5,
    fadeOutSeconds: 4,
    crossfadeSeconds: 4,
  },
  chatTts: {
    enabled: false,
    relayUrl: 'wss://your-domain.example/chat-relay',
    pythonPath: '.venv-f5\\Scripts\\python.exe',
    referenceAudioPath: '',
    referenceText: '',
    includeUsername: true,
    maxCharacters: 280,
    speed: 1.05,
  },
  audio: {
    deviceId: '',
    muted: false,
    captureDesktop: false,
  },
  overlay: {
    size: 72,
  },
};
