import {
  BrainCircuit,
  Check,
  Download,
  FileJson,
  FileText,
  FileVideo,
  FolderOpen,
  ListChecks,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Upload,
  WandSparkles,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppConfig,
  LmStudioModel,
  RoughCutAiSettings,
  RoughCutEditorAgent,
  RoughCutPlan,
  RoughCutProgress,
  RoughCutReasoningEffort,
  RoughCutResult,
  RoughCutScriptItem,
} from '../../../../shared/types';
import { AppTopBar } from '../../widgets/app/AppTopBar';

const OPENAI_MODELS = [
  { id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol — highest quality' },
  { id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra — balanced' },
  { id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna — faster / lower cost' },
];

type DragSelection = { from: number; to: number };

export function RoughCutPage(): JSX.Element {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [lmModels, setLmModels] = useState<LmStudioModel[]>([]);
  const [lmModelMessage, setLmModelMessage] = useState('LM Studio models not loaded');
  const [mediaPath, setMediaPath] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [progress, setProgress] = useState<RoughCutProgress | null>(null);
  const [plan, setPlan] = useState<RoughCutPlan | null>(null);
  const [result, setResult] = useState<RoughCutResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [message, setMessage] = useState('Choose a video or audio file to begin.');
  const [aiProvider, setAiProvider] = useState<'lm-studio' | 'openai'>('lm-studio');
  const [openAiBaseUrl, setOpenAiBaseUrl] = useState('https://api.openai.com/v1');
  const [openAiKey, setOpenAiKey] = useState('');
  const [openAiModel, setOpenAiModel] = useState(OPENAI_MODELS[0].id);
  const [customOpenAiModel, setCustomOpenAiModel] = useState('');
  const [reasoningEffort, setReasoningEffort] = useState<RoughCutReasoningEffort>('medium');
  const [agent, setAgent] = useState<RoughCutEditorAgent>('tight-cut');
  const [dragSelection, setDragSelection] = useState<DragSelection | null>(null);
  const playerRef = useRef<HTMLAudioElement | null>(null);

  const busy = ['extracting', 'transcribing', 'analyzing', 'cutting', 'writing'].includes(progress?.stage ?? '');
  const selectedWords = plan?.items.filter((item) => item.selected).length ?? 0;
  const selectedDuration = plan ? getSelectedDuration(plan.items) : 0;
  const transcriptRows = useMemo(() => (plan ? groupTranscriptRows(plan.items) : []), [plan]);

  useEffect(() => {
    void window.voicy.getConfig().then((nextConfig) => {
      setConfig(nextConfig);
      void refreshLmModels(nextConfig);
    });
    const offProgress = window.voicy.onRoughCutProgress((nextProgress) => {
      setProgress(nextProgress);
      setMessage(nextProgress.message);
    });
    return () => {
      offProgress();
      playerRef.current?.pause();
    };
  }, []);

  useEffect(() => {
    if (!mediaPath) return void setMediaUrl('');
    void window.voicy
      .getMediaUrl(mediaPath)
      .then(setMediaUrl)
      .catch(() => setMediaUrl(''));
  }, [mediaPath]);

  useEffect(() => {
    if (!result?.previewPath) return void setPreviewUrl('');
    void window.voicy
      .getMediaUrl(result.previewPath)
      .then(setPreviewUrl)
      .catch(() => setPreviewUrl(''));
  }, [result?.previewPath]);

  // Every adjustment is persisted immediately while this review is open. A
  // deliberate upload clears it, which is the requested reset behavior.
  useEffect(() => {
    if (plan && mediaPath)
      window.localStorage.setItem(
        draftKey(mediaPath),
        JSON.stringify({ selected: plan.items.filter((item) => item.selected).map((item) => item.id) })
      );
  }, [mediaPath, plan]);

  const updateConfig = async (next: AppConfig): Promise<void> => {
    setConfig(next);
    let saved = config ?? next;
    if (!config || JSON.stringify(config.roughCut) !== JSON.stringify(next.roughCut))
      saved = await window.voicy.patchConfig({ key: 'roughCut', value: next.roughCut });
    if (!config || JSON.stringify(config.summaries) !== JSON.stringify(next.summaries))
      saved = await window.voicy.patchConfig({ key: 'summaries', value: next.summaries });
    if (!config || JSON.stringify(config.videoSubtitles) !== JSON.stringify(next.videoSubtitles))
      saved = await window.voicy.patchConfig({ key: 'videoSubtitles', value: next.videoSubtitles });
    setConfig(saved);
  };

  const refreshLmModels = async (activeConfig = config): Promise<void> => {
    if (!activeConfig) return;
    try {
      const models = await window.voicy.listSummaryModels();
      setLmModels(models);
      setLmModelMessage(models.length ? 'LM Studio models loaded' : 'No loaded LM Studio models found');
    } catch (error) {
      setLmModels([]);
      setLmModelMessage(error instanceof Error ? error.message : 'Could not reach LM Studio');
    }
  };

  const updateRoughCut = async (patch: Partial<AppConfig['roughCut']>): Promise<void> => {
    if (config) await updateConfig({ ...config, roughCut: { ...config.roughCut, ...patch } });
  };

  const getOptions = () =>
    config
      ? {
          outputDirectory: config.roughCut.outputDirectory,
          chunkMinutes: config.roughCut.chunkMinutes,
          minPauseSeconds: config.roughCut.minPauseSeconds,
          keepPaddingSeconds: config.roughCut.keepPaddingSeconds,
          minClipSeconds: config.roughCut.minClipSeconds,
          silenceThresholdDb: config.roughCut.silenceThresholdDb,
          targetKeepPercent: config.roughCut.targetKeepPercent,
        }
      : null;

  const pickMedia = async (): Promise<void> => {
    const path = await window.voicy.pickRoughCutMediaFile();
    if (!path) return;
    window.localStorage.removeItem(draftKey(path));
    playerRef.current?.pause();
    setMediaPath(path);
    setPlan(null);
    setResult(null);
    setProgress(null);
    setMessage('Media selected. Generate the full transcript when ready.');
  };

  const pickOutputFolder = async (): Promise<void> => {
    const path = await window.voicy.pickRoughCutOutputFolder();
    if (path) await updateRoughCut({ outputDirectory: path });
  };
  const pickFfmpeg = async (): Promise<void> => {
    if (!config) return;
    const path = await window.voicy.pickFfmpegExecutable();
    if (path) await updateConfig({ ...config, videoSubtitles: { ...config.videoSubtitles, ffmpegPath: path } });
  };

  const transcribe = async (): Promise<void> => {
    if (!config || !mediaPath || busy) return;
    setPlan(null);
    setResult(null);
    setProgress({ stage: 'extracting', percent: 2, message: 'Preparing verbatim transcript' });
    try {
      const options = getOptions();
      if (!options) return;
      const nextPlan = await window.voicy.analyzeRoughCut(mediaPath, options);
      setPlan(nextPlan);
      setMessage('Full transcript is ready. Drag across the words you want to keep.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Transcript generation failed');
    }
  };

  const makeAiSettings = (): RoughCutAiSettings | null => {
    if (!config) return null;
    if (aiProvider === 'lm-studio')
      return config.summaries.model.trim()
        ? {
            provider: 'lm-studio',
            model: config.summaries.model,
            baseUrl: config.summaries.lmStudioBaseUrl,
            reasoningEffort,
            agent,
          }
        : null;
    const model = openAiModel === '__custom__' ? customOpenAiModel.trim() : openAiModel;
    return openAiKey.trim() && model
      ? { provider: 'openai', model, baseUrl: openAiBaseUrl, apiKey: openAiKey, reasoningEffort, agent }
      : null;
  };

  const autoSelect = async (): Promise<void> => {
    if (!plan || busy) return;
    const settings = makeAiSettings();
    if (!settings)
      return void setMessage(
        aiProvider === 'openai'
          ? 'Enter an OpenAI API key and choose a model first.'
          : 'Choose a loaded LM Studio model first.'
      );
    setResult(null);
    setProgress({ stage: 'analyzing', percent: 3, message: 'AI is reviewing transcript takes' });
    try {
      const options = getOptions();
      if (!options) return;
      const items = await window.voicy.autoSelectRoughCut(plan.items, options, settings);
      setPlan((current) => (current ? { ...current, items } : current));
      setMessage('AI highlights are ready for your review. Drag across any words to change them.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'AI auto-select failed');
    }
  };

  const setSelectionRange = (from: number, to: number): void => {
    const start = Math.min(from, to);
    const end = Math.max(from, to);
    setPlan((current) => {
      if (!current) return current;
      const range = current.items.filter((item) => item.id >= start && item.id <= end);
      const clear = range.length > 0 && range.every((item) => item.selected);
      return {
        ...current,
        items: current.items.map((item) =>
          item.id >= start && item.id <= end
            ? {
                ...item,
                selected: !clear,
                score: !clear ? 100 : 0,
                reason: !clear ? 'Selected manually' : 'Removed manually',
              }
            : item
        ),
      };
    });
  };

  const finishSelection = (to?: number): void => {
    if (!dragSelection) return;
    setSelectionRange(dragSelection.from, to ?? dragSelection.to);
    setDragSelection(null);
  };

  useEffect(() => {
    const stopDrag = (): void => finishSelection();
    window.addEventListener('mouseup', stopDrag);
    return () => window.removeEventListener('mouseup', stopDrag);
  }, [dragSelection]);

  const renderPreview = async (): Promise<void> => {
    if (!config || !mediaPath || !plan || busy || !selectedWords) return;
    setProgress({ stage: 'cutting', percent: 2, message: 'Stitching your selected words into a preview' });
    try {
      const options = getOptions();
      if (!options) return;
      const nextResult = await window.voicy.renderApprovedRoughCut(mediaPath, options, plan.items);
      setResult(nextResult);
      setMessage('Preview is ready below. Confirm export or adjust your highlights and restitch.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Preview generation failed');
    }
  };

  const confirmExport = async (): Promise<void> => {
    if (!result || !config || busy) return;
    try {
      const finalPath = await window.voicy.exportRoughCutPreview(result.previewPath, config.roughCut.outputDirectory);
      setResult((current) => (current ? { ...current, finalPath } : current));
      setMessage('Export confirmed and saved.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not confirm export');
    }
  };

  const playRange = (startMs: number, endMs: number): void => {
    if (!mediaUrl) return;
    playerRef.current?.pause();
    const player = new Audio(mediaUrl);
    playerRef.current = player;
    const begin = (): void => {
      player.currentTime = startMs / 1000;
      void player.play().catch(() => setMessage('Could not play this source range.'));
    };
    player.addEventListener('loadedmetadata', begin, { once: true });
    player.addEventListener('timeupdate', () => {
      if (player.currentTime >= Math.max(startMs + 20, endMs) / 1000) player.pause();
    });
    player.load();
  };

  if (!config)
    return (
      <main className="settings-shell">
        <AppTopBar activeView="rough-cut" />
        <section className="panel full-panel">
          <div className="panel-title">
            <RefreshCw size={18} />
            <h2>Loading transcript editor</h2>
          </div>
        </section>
      </main>
    );

  return (
    <main className="settings-shell">
      <AppTopBar activeView="rough-cut" />
      <header className="settings-header">
        <div>
          <div className="eyebrow">Transcript Editor</div>
          <h1>Keep exactly the words you want, then stitch only those moments together.</h1>
        </div>
      </header>

      <section className="roughcut-workspace">
        <section className="panel roughcut-source-panel">
          <div className="panel-title">
            <Upload size={18} />
            <h2>1. Upload source</h2>
          </div>
          <div className="path-box">
            <span>Video or audio</span>
            <code>{mediaPath || 'MP4, MOV, MP3, WAV, and common formats'}</code>
          </div>
          <button className="primary-button" type="button" onClick={() => void pickMedia()} disabled={busy}>
            <FolderOpen size={17} />
            <span>Upload media</span>
          </button>
          <p className="roughcut-help">
            Uploading a file deliberately starts a fresh transcript and clears its current take selections.
          </p>
        </section>
        <section className="panel roughcut-controls-panel">
          <div className="panel-title">
            <SlidersHorizontal size={18} />
            <h2>Cut tolerances & export</h2>
          </div>
          <div className="time-grid blend-grid">
            <label>
              Phrase handle (seconds)
              <input
                type="number"
                min={0}
                max={5}
                step={0.01}
                value={config.roughCut.keepPaddingSeconds}
                onChange={(event) =>
                  void updateRoughCut({ keepPaddingSeconds: clampDecimal(Number(event.target.value), 0, 5) })
                }
              />
            </label>
            <label>
              Join tolerance (seconds)
              <input
                type="number"
                min={0}
                max={20}
                step={0.05}
                value={config.roughCut.minPauseSeconds}
                onChange={(event) =>
                  void updateRoughCut({ minPauseSeconds: clampDecimal(Number(event.target.value), 0, 20) })
                }
              />
            </label>
            <label>
              Minimum clip (seconds)
              <input
                type="number"
                min={0}
                max={60}
                step={0.05}
                value={config.roughCut.minClipSeconds}
                onChange={(event) =>
                  void updateRoughCut({ minClipSeconds: clampDecimal(Number(event.target.value), 0, 60) })
                }
              />
            </label>
          </div>
          <label>
            Whisper chunk length (minutes)
            <input
              type="number"
              min={1}
              step={0.5}
              value={config.roughCut.chunkMinutes}
              onChange={(event) =>
                void updateRoughCut({ chunkMinutes: clampMinimumDecimal(Number(event.target.value), 1) })
              }
            />
          </label>
          <p className="roughcut-help">
            Source length is unlimited. This only controls the size of each sequential Whisper job.
          </p>
          <label>
            ffmpeg
            <div className="inline-field">
              <input
                value={config.videoSubtitles.ffmpegPath}
                onChange={(event) =>
                  void updateConfig({
                    ...config,
                    videoSubtitles: { ...config.videoSubtitles, ffmpegPath: event.target.value },
                  })
                }
              />
              <button type="button" className="icon-button" onClick={() => void pickFfmpeg()} title="Choose ffmpeg.exe">
                <FolderOpen size={17} />
              </button>
            </div>
          </label>
          <label>
            Export directory
            <div className="inline-field">
              <input
                value={config.roughCut.outputDirectory}
                placeholder="rough-cuts next to the source"
                onChange={(event) => void updateRoughCut({ outputDirectory: event.target.value })}
              />
              <button
                type="button"
                className="icon-button"
                onClick={() => void pickOutputFolder()}
                title="Choose export directory"
              >
                <FolderOpen size={17} />
              </button>
            </div>
          </label>
          <button
            className="secondary-button compact-button"
            type="button"
            onClick={() =>
              void (config.roughCut.outputDirectory
                ? window.voicy.openFolder(config.roughCut.outputDirectory)
                : window.voicy.showInFolder(mediaPath))
            }
            disabled={!config.roughCut.outputDirectory && !mediaPath}
          >
            <FolderOpen size={17} />
            <span>Open export folder</span>
          </button>
        </section>
        <section className="panel roughcut-ai-panel">
          <div className="panel-title">
            <BrainCircuit size={18} />
            <h2>Optional AI take selector</h2>
          </div>
          <label>
            Provider
            <select
              value={aiProvider}
              onChange={(event) => setAiProvider(event.target.value as 'lm-studio' | 'openai')}
            >
              <option value="lm-studio">Local LM Studio</option>
              <option value="openai">Remote OpenAI</option>
            </select>
          </label>
          {aiProvider === 'lm-studio' ? (
            <>
              <label>
                Loaded model
                <select
                  value={config.summaries.model}
                  onChange={(event) =>
                    void updateConfig({ ...config, summaries: { ...config.summaries, model: event.target.value } })
                  }
                >
                  <option value="">Choose a loaded LM Studio model</option>
                  {config.summaries.model && !lmModels.some((model) => model.id === config.summaries.model) ? (
                    <option value={config.summaries.model}>{config.summaries.model}</option>
                  ) : null}
                  {lmModels.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                LM Studio URL
                <input
                  value={config.summaries.lmStudioBaseUrl}
                  onChange={(event) =>
                    void updateConfig({
                      ...config,
                      summaries: { ...config.summaries, lmStudioBaseUrl: event.target.value },
                    })
                  }
                />
              </label>
              <button
                className="secondary-button compact-button"
                type="button"
                onClick={() => void refreshLmModels()}
                disabled={busy}
              >
                <RefreshCw size={17} />
                <span>Refresh models</span>
              </button>
              <div className="saved-row">
                <BrainCircuit size={16} />
                <span>{lmModelMessage}</span>
              </div>
            </>
          ) : (
            <>
              <label>
                OPENAI_BASE_URL
                <input value={openAiBaseUrl} onChange={(event) => setOpenAiBaseUrl(event.target.value)} />
              </label>
              <label>
                OPENAI_API_KEY{' '}
                <small>Masked and used only for this selection request; never saved to app config.</small>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={openAiKey}
                  onChange={(event) => setOpenAiKey(event.target.value)}
                  placeholder="sk-…"
                />
              </label>
              <label>
                OpenAI / Codex model
                <select value={openAiModel} onChange={(event) => setOpenAiModel(event.target.value)}>
                  {OPENAI_MODELS.map((model) => (
                    <option key={model.id} value={model.id}>
                      {model.label}
                    </option>
                  ))}
                  <option value="__custom__">Custom model ID…</option>
                </select>
              </label>
              {openAiModel === '__custom__' ? (
                <label>
                  Custom model ID
                  <input
                    value={customOpenAiModel}
                    onChange={(event) => setCustomOpenAiModel(event.target.value)}
                    placeholder="your model ID"
                  />
                </label>
              ) : null}
            </>
          )}
          <div className="time-grid blend-grid">
            <label>
              Reasoning
              <select
                value={reasoningEffort}
                onChange={(event) => setReasoningEffort(event.target.value as RoughCutReasoningEffort)}
              >
                {['none', 'low', 'medium', 'high', 'xhigh', 'max'].map((value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Editor agent
              <select value={agent} onChange={(event) => setAgent(event.target.value as RoughCutEditorAgent)}>
                <option value="tight-cut">Tight cut</option>
                <option value="story-editor">Story editor</option>
                <option value="gentle-cleanup">Gentle cleanup</option>
              </select>
            </label>
          </div>
          <button className="secondary-button" type="button" onClick={() => void autoSelect()} disabled={!plan || busy}>
            <WandSparkles size={17} />
            <span>LLM auto-select</span>
          </button>
        </section>
      </section>

      <section className="panel roughcut-progress-panel">
        <div className="progress-bar">
          <span style={{ width: `${progress?.percent ?? (plan ? 100 : 0)}%` }} />
        </div>
        <div className="saved-row">
          <FileVideo size={16} />
          <span>{message}</span>
        </div>
      </section>

      {plan ? (
        <section className="panel transcript-editor-panel">
          <div className="transcript-editor-heading">
            <div>
              <div className="panel-title">
                <ListChecks size={18} />
                <h2>2. Highlight the takes to keep</h2>
              </div>
              <p>
                Click a word or drag across a phrase. Dragging an already highlighted range removes it, so every
                highlight is reversible and saved as you work.
              </p>
            </div>
            <div className="model-meta">
              <span>{selectedWords} words selected</span>
              <span>{formatDuration(selectedDuration)}</span>
              <span>{formatDuration(plan.targetDurationMs)} suggested budget</span>
            </div>
          </div>
          <div className="transcript-column-head">
            <span>Verbatim transcript</span>
            <span>Premiere timecode</span>
          </div>
          <div className="transcript-scroll">
            {transcriptRows.map((row) => (
              <div className="transcript-row" key={row.key}>
                <div className="transcript-words">
                  <button
                    className="phrase-play-button"
                    type="button"
                    onClick={() => playRange(row.startMs, row.endMs)}
                    title="Play this phrase"
                  >
                    <Play size={14} fill="currentColor" />
                  </button>
                  {row.items.map((item) => (
                    <span
                      key={item.id}
                      className={`transcript-word ${item.selected ? 'selected' : ''} ${isInDragRange(item.id, dragSelection) ? 'dragging' : ''}`}
                      onMouseDown={(event) => {
                        if (event.button !== 0) return;
                        event.preventDefault();
                        setDragSelection({ from: item.id, to: item.id });
                      }}
                      onMouseEnter={() => {
                        if (dragSelection) setDragSelection({ ...dragSelection, to: item.id });
                      }}
                      onMouseUp={() => finishSelection(item.id)}
                    >
                      {item.text}
                    </span>
                  ))}
                </div>
                <code>
                  {formatPremiereTimecode(row.startMs)} – {formatPremiereTimecode(row.endMs)}
                </code>
              </div>
            ))}
          </div>
          <div className="transcript-done-bar">
            <div>
              <strong>At the end of your review?</strong>
              <span>Build a playable preview only from the highlighted words.</span>
            </div>
            <button
              className="primary-button"
              type="button"
              onClick={() => void renderPreview()}
              disabled={busy || !selectedWords}
            >
              {busy ? <RefreshCw size={17} /> : <Scissors size={17} />}
              <span>{busy ? 'Stitching preview' : 'Done — create preview'}</span>
            </button>
          </div>
        </section>
      ) : null}

      {result ? (
        <section className="panel roughcut-preview-panel">
          <div className="panel-title">
            <FileVideo size={18} />
            <h2>3. Review stitched preview</h2>
          </div>
          {previewUrl ? (
            result.mediaKind === 'video' ? (
              <video className="roughcut-media-preview" src={previewUrl} controls />
            ) : (
              <audio className="roughcut-audio-preview" src={previewUrl} controls />
            )
          ) : null}
          <div className="path-box">
            <span>Preview</span>
            <code>{result.previewPath}</code>
          </div>
          <div className="button-row">
            <button className="secondary-button" type="button" onClick={() => setResult(null)}>
              <RotateCcw size={17} />
              <span>Adjust highlights / restitch</span>
            </button>
            <button
              className="primary-button"
              type="button"
              onClick={() => void confirmExport()}
              disabled={busy || Boolean(result.finalPath)}
            >
              <Download size={17} />
              <span>{result.finalPath ? 'Export confirmed' : 'Confirm export'}</span>
            </button>
          </div>
          {result.finalPath ? (
            <div className="path-box">
              <span>Final export</span>
              <code>{result.finalPath}</code>
              <button
                className="secondary-button compact-button"
                type="button"
                onClick={() => void window.voicy.revealRoughCutFile(result.finalPath!)}
              >
                <FolderOpen size={17} />
                <span>Reveal export</span>
              </button>
            </div>
          ) : null}
          <div className="button-row">
            <button
              className="secondary-button"
              type="button"
              onClick={() => void window.voicy.revealRoughCutFile(result.edlPath)}
            >
              <FileJson size={17} />
              <span>Reveal edit decision JSON</span>
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={() => void window.voicy.revealRoughCutFile(result.transcriptPath)}
            >
              <FileText size={17} />
              <span>Reveal review transcript</span>
            </button>
          </div>
        </section>
      ) : null}

      {!plan && !result ? (
        <section className="panel roughcut-start-panel">
          <div className="panel-title">
            <FileText size={18} />
            <h2>Generate verbatim transcript</h2>
          </div>
          <p>
            The transcript includes what Whisper recognizes as spoken — including “um”, “uh”, and false starts — with a
            timecode beside every phrase.
          </p>
          <button
            className="primary-button"
            type="button"
            onClick={() => void transcribe()}
            disabled={!mediaPath || busy}
          >
            {busy ? <RefreshCw size={17} /> : <FileText size={17} />}
            <span>{busy ? 'Generating transcript' : 'Generate full transcript'}</span>
          </button>
        </section>
      ) : null}
    </main>
  );
}

function groupTranscriptRows(
  items: RoughCutScriptItem[]
): Array<{ key: string; items: RoughCutScriptItem[]; startMs: number; endMs: number }> {
  const rows: Array<{ key: string; items: RoughCutScriptItem[]; startMs: number; endMs: number }> = [];
  let current: RoughCutScriptItem[] = [];
  const flush = (): void => {
    if (current.length) {
      rows.push({
        key: `${current[0].id}-${current[current.length - 1].id}`,
        items: current,
        startMs: current[0].startMs,
        endMs: current[current.length - 1].endMs,
      });
      current = [];
    }
  };
  for (const item of items) {
    const previous = current[current.length - 1];
    if (
      previous &&
      (item.startMs - previous.endMs > 850 ||
        current.length >= 20 ||
        (current.length >= 8 && /[.!?]["')\]]?$/.test(previous.text)))
    )
      flush();
    current.push(item);
  }
  flush();
  return rows;
}

function getSelectedDuration(items: RoughCutScriptItem[]): number {
  return items
    .filter((item) => item.selected)
    .reduce((total, item) => total + Math.max(0, item.endMs - item.startMs), 0);
}
function isInDragRange(id: number, selection: DragSelection | null): boolean {
  return Boolean(
    selection && id >= Math.min(selection.from, selection.to) && id <= Math.max(selection.from, selection.to)
  );
}
function draftKey(path: string): string {
  return `voicy:roughcut-selections:${path}`;
}
function clampDecimal(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(max, Number(value.toFixed(2)))) : min;
}
function clampMinimumDecimal(value: number, min: number): number {
  return Number.isFinite(value) ? Math.max(min, Number(value.toFixed(2))) : min;
}
function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
function formatPremiereTimecode(ms: number): string {
  const safe = Math.max(0, Math.floor(ms));
  const totalSeconds = Math.floor(safe / 1000);
  const frames = Math.floor(((safe % 1000) / 1000) * 30);
  return `${String(Math.floor(totalSeconds / 3600)).padStart(2, '0')}:${String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}
