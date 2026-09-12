import {
  Check,
  Clipboard,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Keyboard,
  Mic,
  MicOff,
  RefreshCw,
  Settings,
} from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppConfig,
  DictationState,
  DownloadProgress,
  ModelStatus,
  RecordingTextFile,
  RuntimeStatus,
  WhisperModel,
} from '../../../../shared/types';
import { AppTopBar } from '../../widgets/app/AppTopBar';

export function SettingsPage(): JSX.Element {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [models, setModels] = useState<WhisperModel[]>([]);
  const [modelStatus, setModelStatus] = useState<ModelStatus | null>(null);
  const [liveModelStatus, setLiveModelStatus] = useState<ModelStatus | null>(null);
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatus | null>(null);
  const [progress, setProgress] = useState<DownloadProgress | null>(null);
  const [modelFolder, setModelFolder] = useState('');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [recordings, setRecordings] = useState<RecordingTextFile[]>([]);
  const [copiedRecording, setCopiedRecording] = useState('');
  const [state, setState] = useState<DictationState>({ status: 'idle' });
  const [capturingHotkey, setCapturingHotkey] = useState(false);
  const [saved, setSaved] = useState(false);
  const recordingsViewport = useRef<HTMLDivElement>(null);

  const selectedModel = useMemo(() => models.find((model) => model.id === config?.local.modelId), [models, config]);
  const selectedLiveModel = useMemo(
    () => models.find((model) => model.id === config?.local.liveModelId),
    [models, config]
  );
  const recordingsVirtualizer = useVirtualizer({
    count: recordings.length,
    getScrollElement: () => recordingsViewport.current,
    estimateSize: () => 66,
    overscan: 5,
  });

  const refreshDevices = useCallback(async () => {
    await navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => stream.getTracks().forEach((track) => track.stop()));
    const all = await navigator.mediaDevices.enumerateDevices();
    setDevices(all.filter((device) => device.kind === 'audioinput'));
  }, []);

  const refreshModelStatus = useCallback(async (modelId: string) => {
    setModelStatus(await window.voicy.getModelStatus(modelId));
  }, []);

  const refreshLiveModelStatus = useCallback(async (modelId: string) => {
    setLiveModelStatus(await window.voicy.getModelStatus(modelId));
  }, []);

  const refreshRecordings = useCallback(async () => {
    setRecordings(await window.voicy.listRecordings());
  }, []);

  useEffect(() => {
    if (!window.voicy) return undefined;
    void Promise.all([window.voicy.getConfig(), window.voicy.listModels(), window.voicy.listRecordings()]).then(
      ([nextConfig, nextModels, nextRecordings]) => {
        setConfig(nextConfig);
        setModels(nextModels);
        setRecordings(nextRecordings);
        void refreshModelStatus(nextConfig.local.modelId);
        void refreshLiveModelStatus(nextConfig.local.liveModelId);
      }
    );
    void window.voicy.getModelFolder().then(setModelFolder);
    void window.voicy.getRuntimeStatus().then(setRuntimeStatus);
    void refreshDevices().catch(() => undefined);
    const offState = window.voicy.onDictationState(setState);
    const offProgress = window.voicy.onDownloadProgress(setProgress);
    return () => {
      offState();
      offProgress();
    };
  }, [refreshDevices, refreshLiveModelStatus, refreshModelStatus]);

  useEffect(() => {
    if (!state.lastText) return;
    void refreshRecordings();
  }, [refreshRecordings, state.lastText]);

  if (!window.voicy) {
    return (
      <main className="settings-shell">
        <section className="panel full-panel">
          <div className="panel-title">
            <Settings size={18} />
            <h2>Voicy did not load its desktop bridge</h2>
          </div>
          <p className="body-copy">
            Reinstall from the latest installer and restart the app. The renderer is visible, but Electron did not
            attach the preload API.
          </p>
        </section>
      </main>
    );
  }

  if (!config) {
    return (
      <main className="settings-shell">
        <section className="panel full-panel">
          <div className="panel-title">
            <RefreshCw size={18} />
            <h2>Loading settings</h2>
          </div>
        </section>
      </main>
    );
  }

  const updateConfig = async (next: AppConfig): Promise<void> => {
    setConfig(next);
    let saved = config;
    if (config.activationMode !== next.activationMode)
      saved = await window.voicy.patchConfig({ key: 'activationMode', value: next.activationMode });
    if (config.hotkey !== next.hotkey) saved = await window.voicy.patchConfig({ key: 'hotkey', value: next.hotkey });
    if (JSON.stringify(config.output) !== JSON.stringify(next.output))
      saved = await window.voicy.patchConfig({ key: 'output', value: next.output });
    if (JSON.stringify(config.audio) !== JSON.stringify(next.audio))
      saved = await window.voicy.patchConfig({ key: 'audio', value: next.audio });
    if (JSON.stringify(config.local) !== JSON.stringify(next.local))
      saved = await window.voicy.patchConfig({ key: 'local', value: next.local });
    setConfig(saved);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1200);
  };

  const downloadSelectedModel = async (): Promise<void> => {
    setProgress(null);
    const status = await window.voicy.downloadModel(config.local.modelId);
    setModelStatus(status);
  };

  const downloadLiveModel = async (): Promise<void> => {
    setProgress(null);
    const status = await window.voicy.downloadModel(config.local.liveModelId);
    setLiveModelStatus(status);
    if (config.local.liveModelId === config.local.modelId) setModelStatus(status);
  };

  const pickExecutable = async (): Promise<void> => {
    const path = await window.voicy.pickWhisperExecutable();
    if (path) await updateConfig({ ...config, local: { ...config.local, whisperExecutablePath: path } });
  };

  const installRuntime = async (): Promise<void> => {
    setProgress(null);
    const status = await window.voicy.installRuntime();
    setRuntimeStatus(status);
    if (
      !config.local.whisperExecutablePath.trim() ||
      /^whisper-cli(\.exe)?$/i.test(config.local.whisperExecutablePath.trim())
    ) {
      await updateConfig({ ...config, local: { ...config.local, whisperExecutablePath: status.executablePath } });
    }
  };

  const copyRecording = async (id: string): Promise<void> => {
    await window.voicy.copyRecording(id);
    setCopiedRecording(id);
    window.setTimeout(() => setCopiedRecording(''), 1200);
  };

  return (
    <main className="settings-shell">
      <AppTopBar activeView="settings" state={state} />

      <header className="settings-header">
        <div>
          <div className="eyebrow">Settings</div>
          <h1>Voice dictation controls.</h1>
        </div>
      </header>

      <section className="settings-grid">
        <div className="settings-column">
          <section className="panel">
            <div className="panel-title">
              <Settings size={18} />
              <h2>Transcription</h2>
            </div>
            <div className="local-transcription-banner">Local whisper.cpp transcription</div>
            <label>
              Output behavior
              <select
                value={config.output.mode}
                onChange={(event) =>
                  void updateConfig({
                    ...config,
                    output: { ...config.output, mode: event.target.value as AppConfig['output']['mode'] },
                  })
                }
              >
                <option value="transcribe">Transcribe as spoken</option>
                <option value="translateEnglish">Translate speech to English</option>
              </select>
            </label>
          </section>

          <section className="panel">
            <div className="panel-title">
              <Keyboard size={18} />
              <h2>Activation</h2>
            </div>
            <label>
              Mode
              <select
                value={config.activationMode}
                onChange={(event) =>
                  void updateConfig({ ...config, activationMode: event.target.value as AppConfig['activationMode'] })
                }
              >
                <option value="toggle">Toggle hotkey</option>
                <option value="pushToTalk">Push to talk</option>
              </select>
            </label>
            <label>
              Global hotkey
              <input
                aria-label="Global hotkey"
                className={capturingHotkey ? 'hotkey-input recording-hotkey' : 'hotkey-input'}
                value={capturingHotkey ? 'Press shortcut...' : config.hotkey}
                readOnly
                onFocus={() => setCapturingHotkey(true)}
                onBlur={() => setCapturingHotkey(false)}
                onKeyDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  if (event.key === 'Escape') {
                    event.currentTarget.blur();
                    return;
                  }

                  const hotkey = formatHotkey(event);
                  if (!hotkey) return;
                  void updateConfig({ ...config, hotkey });
                  event.currentTarget.blur();
                }}
              />
            </label>
            <div className="hint">Click the field, then press the shortcut you want, for example Control+Alt+D.</div>
          </section>

          <section className="panel">
            <div className="panel-title">
              <Mic size={18} />
              <h2>Microphone</h2>
            </div>
            <label>
              Input device
              <select
                value={config.audio.deviceId}
                onChange={(event) =>
                  void updateConfig({ ...config, audio: { ...config.audio, deviceId: event.target.value } })
                }
              >
                <option value="">System default</option>
                {devices.map((device) => (
                  <option key={device.deviceId} value={device.deviceId}>
                    {device.label || `Microphone ${device.deviceId.slice(0, 6)}`}
                  </option>
                ))}
              </select>
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={config.audio.captureDesktop}
                onChange={(event) =>
                  void updateConfig({ ...config, audio: { ...config.audio, captureDesktop: event.target.checked } })
                }
              />
              <span>Include desktop audio when recording</span>
              <Mic size={17} />
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={config.audio.muted}
                onChange={(event) =>
                  void updateConfig({ ...config, audio: { ...config.audio, muted: event.target.checked } })
                }
              />
              <span>{config.audio.muted ? 'Voicy microphone muted' : 'Voicy microphone enabled'}</span>
              {config.audio.muted ? <MicOff size={17} /> : <Mic size={17} />}
            </label>
            <button className="secondary-button" type="button" onClick={() => void refreshDevices()}>
              <RefreshCw size={17} />
              <span>Refresh devices</span>
            </button>
            <div className="saved-row">
              <Check size={16} />
              <span>{saved ? 'Settings saved' : 'Changes apply immediately'}</span>
            </div>
          </section>
        </div>

        <section className="panel recordings-panel">
          <div className="panel-title">
            <FileText size={18} />
            <h2>Voice Recordings</h2>
          </div>
          <div className="recording-list virtual-list" ref={recordingsViewport}>
            {recordings.length ? (
              <div className="virtual-list-canvas" style={{ height: recordingsVirtualizer.getTotalSize() }}>
                {recordingsVirtualizer.getVirtualItems().map((virtualRow) => {
                  const recording = recordings[virtualRow.index];
                  return (
                    <div
                      className="virtual-list-row"
                      data-index={virtualRow.index}
                      ref={recordingsVirtualizer.measureElement}
                      style={{ transform: `translateY(${virtualRow.start}px)` }}
                      key={recording.id}
                    >
                      <div className="recording-row">
                        <div>
                          <strong>{recording.name}</strong>
                          <span>
                            {new Date(recording.createdAt).toLocaleString()} ·{' '}
                            {Math.max(1, Math.round(recording.sizeBytes / 1024))} KB
                          </span>
                        </div>
                        <button
                          className="icon-button"
                          type="button"
                          onClick={() => void copyRecording(recording.id)}
                          title="Copy contents"
                        >
                          {copiedRecording === recording.id ? <Check size={17} /> : <Clipboard size={17} />}
                        </button>
                        <button
                          className="icon-button"
                          type="button"
                          onClick={() => void window.voicy.showInFolder(recording.path)}
                          title="Show in folder"
                        >
                          <FolderOpen size={17} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="empty-recordings">
                <FileText size={18} />
                <span>No saved transcripts yet.</span>
              </div>
            )}
          </div>
          <button className="secondary-button" type="button" onClick={() => void window.voicy.revealRecordingsFolder()}>
            <FolderOpen size={17} />
            <span>Reveal recordings folder</span>
          </button>
        </section>

        <section className="panel local-model-panel">
          <div className="panel-title">
            <HardDrive size={18} />
            <h2>Local Model</h2>
          </div>
          <label className="check-row">
            <input
              type="checkbox"
              checked={config.local.streamingEnabled}
              onChange={(event) =>
                void updateConfig({ ...config, local: { ...config.local, streamingEnabled: event.target.checked } })
              }
            />
            <span>Show live partial words while I speak</span>
            <Mic size={17} />
          </label>
          <label>
            Live partial model
            <select
              value={config.local.liveModelId}
              disabled={!config.local.streamingEnabled}
              onChange={(event) => {
                const liveModelId = event.target.value;
                void updateConfig({ ...config, local: { ...config.local, liveModelId } });
                void refreshLiveModelStatus(liveModelId);
              }}
            >
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.label} · {model.disk}
                </option>
              ))}
            </select>
          </label>
          <div className="model-meta">
            <span>{selectedLiveModel?.multilingual ? 'Multilingual' : 'English only'}</span>
            <span>{liveModelStatus?.downloaded ? 'Live model ready' : 'Live model not downloaded'}</span>
          </div>
          <div className="button-row">
            <button
              className="primary-button"
              type="button"
              onClick={() => void downloadLiveModel()}
              disabled={!config.local.streamingEnabled || progress?.state === 'downloading'}
            >
              {liveModelStatus?.downloaded ? <Check size={17} /> : <Download size={17} />}
              <span>{liveModelStatus?.downloaded ? 'Live model downloaded' : 'Download live model'}</span>
            </button>
          </div>
          <label>
            Live update interval
            <select
              value={config.local.partialIntervalMs}
              disabled={!config.local.streamingEnabled}
              onChange={(event) =>
                void updateConfig({
                  ...config,
                  local: { ...config.local, partialIntervalMs: Number(event.target.value) },
                })
              }
            >
              <option value={300}>Fast · 300 ms</option>
              <option value={450}>Balanced · 450 ms</option>
              <option value={700}>Efficient · 700 ms</option>
            </select>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={config.local.accurateFinalPass}
              onChange={(event) =>
                void updateConfig({ ...config, local: { ...config.local, accurateFinalPass: event.target.checked } })
              }
            />
            <span>Refine the finished recording with the final model</span>
            <Check size={17} />
          </label>
          <div className="hint">
            The live model stays loaded for fast partial text. At stop, the final model replaces it with the more
            accurate transcript. If the live model is missing, Voicy temporarily uses the downloaded final model.
          </div>
          <label>
            Final accuracy model
            <select
              value={config.local.modelId}
              onChange={(event) => {
                const modelId = event.target.value;
                void updateConfig({ ...config, local: { ...config.local, modelId } });
                void refreshModelStatus(modelId);
              }}
            >
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.label} · {model.disk}
                </option>
              ))}
            </select>
          </label>
          <div className="model-meta">
            <span>{selectedModel?.multilingual ? 'Multilingual' : 'English only'}</span>
            {selectedModel?.quantized ? <span>Quantized</span> : null}
            {selectedModel?.diarization ? <span>Diarization</span> : null}
            <span>{modelStatus?.downloaded ? 'Downloaded' : 'Not downloaded'}</span>
          </div>
          <label>
            Spoken language
            <select
              value={config.local.language}
              onChange={(event) =>
                void updateConfig({ ...config, local: { ...config.local, language: event.target.value } })
              }
            >
              <option value="auto">Auto detect</option>
              <option value="en">English</option>
              <option value="ru">Russian</option>
              <option value="es">Spanish</option>
              <option value="fr">French</option>
              <option value="de">German</option>
              <option value="it">Italian</option>
              <option value="pt">Portuguese</option>
              <option value="pl">Polish</option>
              <option value="uk">Ukrainian</option>
              <option value="tr">Turkish</option>
              <option value="zh">Chinese</option>
              <option value="ja">Japanese</option>
              <option value="ko">Korean</option>
              <option value="ar">Arabic</option>
            </select>
          </label>
          <label>
            CPU threads
            <input
              type="number"
              min={1}
              max={32}
              value={config.local.threads}
              onChange={(event) =>
                void updateConfig({
                  ...config,
                  local: {
                    ...config.local,
                    threads: Math.max(1, Math.min(32, Number(event.target.value) || 1)),
                  },
                })
              }
            />
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={config.local.useGpu}
              onChange={(event) =>
                void updateConfig({ ...config, local: { ...config.local, useGpu: event.target.checked } })
              }
            />
            <span>Use GPU when the selected whisper-cli.exe supports it</span>
            <HardDrive size={17} />
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={config.local.flashAttention}
              onChange={(event) =>
                void updateConfig({ ...config, local: { ...config.local, flashAttention: event.target.checked } })
              }
            />
            <span>Enable flash attention</span>
            <Check size={17} />
          </label>
          <div className="hint">
            For faster local transcription, use Large v3 Turbo, a Q5 model, or a smaller model. Large v1 is accurate but
            slow on CPU.
          </div>
          <div className="gpu-note">
            <strong>RTX 3090 setup</strong>
            <span>
              For NVIDIA acceleration, choose a whisper-cli.exe built with CUDA support. The official whisper.cpp build
              flag is GGML_CUDA=1.
            </span>
            <code>cmake -B build -DGGML_CUDA=1</code>
            <code>cmake --build build -j --config Release</code>
          </div>
          <div className="path-box">
            <span>Model file</span>
            <code>{modelStatus?.path ?? `${modelFolder}\\ggml-${config.local.modelId}.bin`}</code>
          </div>
          <div className="button-row">
            <button
              className="primary-button"
              type="button"
              onClick={() => void downloadSelectedModel()}
              disabled={progress?.state === 'downloading'}
            >
              {modelStatus?.downloaded ? <Check size={17} /> : <Download size={17} />}
              <span>{modelStatus?.downloaded ? 'Use this local model' : 'Download selected model'}</span>
            </button>
            <button
              className="secondary-button compact-button"
              type="button"
              onClick={() => void window.voicy.revealModelFolder()}
            >
              <FolderOpen size={17} />
              <span>Reveal folder</span>
            </button>
          </div>
          {progress ? (
            <div className="progress-wrap">
              <div className="progress-bar">
                <span style={{ width: `${progress.percent ?? 8}%` }} />
              </div>
              <small>
                {progress.message ?? `${progress.state}${progress.percent ? ` · ${progress.percent}%` : ''}`}
              </small>
            </div>
          ) : null}
          <label>
            whisper.cpp runtime
            <div className="runtime-card">
              <div>
                <strong>
                  {runtimeStatus?.downloaded && runtimeStatus.streamingAvailable
                    ? 'Batch and live runtime installed'
                    : runtimeStatus?.downloaded
                      ? 'Batch runtime installed; live server missing'
                      : 'whisper.cpp runtime missing'}
                </strong>
                <code>{runtimeStatus?.executablePath ?? 'Loading runtime path...'}</code>
                {runtimeStatus?.serverExecutablePath ? <code>{runtimeStatus.serverExecutablePath}</code> : null}
              </div>
              <div className="button-row">
                <button
                  className="primary-button"
                  type="button"
                  onClick={() => void installRuntime()}
                  disabled={progress?.modelId === 'whisper-runtime' && progress.state === 'downloading'}
                >
                  {runtimeStatus?.downloaded ? <Check size={17} /> : <Download size={17} />}
                  <span>
                    {runtimeStatus?.downloaded && runtimeStatus.streamingAvailable
                      ? 'Use installed runtime'
                      : runtimeStatus?.downloaded
                        ? 'Repair live runtime'
                        : 'Download whisper.cpp runtime'}
                  </span>
                </button>
                <button
                  className="secondary-button compact-button"
                  type="button"
                  onClick={() => void window.voicy.revealRuntimeFolder()}
                >
                  <FolderOpen size={17} />
                  <span>Reveal runtime</span>
                </button>
              </div>
            </div>
          </label>
          <label>
            Custom whisper-cli.exe
            <div className="inline-field">
              <input
                value={config.local.whisperExecutablePath}
                placeholder={runtimeStatus?.executablePath ?? 'whisper-cli.exe or full path'}
                onChange={(event) =>
                  void updateConfig({
                    ...config,
                    local: { ...config.local, whisperExecutablePath: event.target.value },
                  })
                }
              />
              <button
                type="button"
                className="icon-button"
                onClick={() => void pickExecutable()}
                title="Choose whisper-cli.exe"
              >
                <FolderOpen size={17} />
              </button>
            </div>
          </label>
        </section>
      </section>
    </main>
  );
}

function formatHotkey(event: KeyboardEvent<HTMLInputElement>): string {
  const key = normalizeShortcutKey(event.key);
  if (!key) return '';

  const parts: string[] = [];
  if (event.ctrlKey || event.metaKey) parts.push('CommandOrControl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

function normalizeShortcutKey(key: string): string {
  if (['Control', 'Shift', 'Alt', 'Meta', 'Dead', 'Escape'].includes(key)) return '';
  if (key === ' ') return 'Space';
  if (/^[a-z]$/i.test(key)) return key.toUpperCase();
  if (/^\d$/.test(key)) return key;
  const namedKeys: Record<string, string> = {
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Backspace: 'Backspace',
    Delete: 'Delete',
    Enter: 'Enter',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Tab: 'Tab',
    Insert: 'Insert',
  };
  if (namedKeys[key]) return namedKeys[key];
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) return key;
  return '';
}
