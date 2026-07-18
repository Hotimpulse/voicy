import { BrainCircuit, Check, Eye, FileJson, FileText, FileVideo, FolderOpen, ListChecks, RefreshCw, Scissors, SlidersHorizontal, Video } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppConfig, LmStudioModel, RoughCutOptions, RoughCutPlan, RoughCutProgress, RoughCutResult, RoughCutScriptItem } from "../../../../shared/types";
import { AppTopBar } from "../../widgets/app/AppTopBar";

export function RoughCutPage(): JSX.Element {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [lmModels, setLmModels] = useState<LmStudioModel[]>([]);
  const [lmModelMessage, setLmModelMessage] = useState("LM Studio models not loaded");
  const [videoPath, setVideoPath] = useState("");
  const [progress, setProgress] = useState<RoughCutProgress | null>(null);
  const [plan, setPlan] = useState<RoughCutPlan | null>(null);
  const [result, setResult] = useState<RoughCutResult | null>(null);
  const [message, setMessage] = useState("Ready");
  const [scriptOpen, setScriptOpen] = useState(false);
  const busy =
    progress?.stage === "extracting" ||
    progress?.stage === "transcribing" ||
    progress?.stage === "analyzing" ||
    progress?.stage === "cutting" ||
    progress?.stage === "writing";
  const analyzeDisabledReason = !videoPath
    ? "Choose a source video before analyzing the script."
    : !config?.summaries.model.trim()
      ? "Choose an LM Studio model before analyzing the script."
      : "";

  useEffect(() => {
    if (!window.voicy) return undefined;
    void window.voicy.getConfig().then((nextConfig) => {
      setConfig(nextConfig);
      void refreshLmModels();
    });
    const offProgress = window.voicy.onRoughCutProgress((nextProgress) => {
      setProgress(nextProgress);
      setMessage(nextProgress.message);
    });
    return () => offProgress();
  }, []);

  const updateConfig = async (next: AppConfig): Promise<void> => {
    setConfig(next);
    let saved = config ?? next;
    if (!config || JSON.stringify(config.roughCut) !== JSON.stringify(next.roughCut)) saved = await window.voicy.patchConfig({ key: "roughCut", value: next.roughCut });
    if (!config || JSON.stringify(config.summaries) !== JSON.stringify(next.summaries)) saved = await window.voicy.patchConfig({ key: "summaries", value: next.summaries });
    if (!config || JSON.stringify(config.videoSubtitles) !== JSON.stringify(next.videoSubtitles)) saved = await window.voicy.patchConfig({ key: "videoSubtitles", value: next.videoSubtitles });
    setConfig(saved);
  };

  const refreshLmModels = async (): Promise<void> => {
    try {
      const models = await window.voicy.listSummaryModels();
      setLmModels(models);
      setLmModelMessage(models.length ? "LM Studio models loaded" : "No loaded LM Studio models found");
    } catch (error) {
      setLmModels([]);
      setLmModelMessage(error instanceof Error ? error.message : "Could not reach LM Studio");
    }
  };

  const updateRoughCut = async (patch: Partial<AppConfig["roughCut"]>): Promise<void> => {
    if (!config) return;
    await updateConfig({ ...config, roughCut: { ...config.roughCut, ...patch } });
  };

  const pickVideo = async (): Promise<void> => {
    const path = await window.voicy.pickRoughCutVideoFile();
    if (path) {
      setVideoPath(path);
      setPlan(null);
      setResult(null);
      setMessage("Video selected");
    }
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

  const getOptions = (): RoughCutOptions | null => {
    if (!config) return null;
    return {
      outputDirectory: config.roughCut.outputDirectory,
      chunkMinutes: config.roughCut.chunkMinutes,
      minPauseSeconds: config.roughCut.minPauseSeconds,
      keepPaddingSeconds: config.roughCut.keepPaddingSeconds,
      minClipSeconds: config.roughCut.minClipSeconds,
      silenceThresholdDb: config.roughCut.silenceThresholdDb,
      targetKeepPercent: config.roughCut.targetKeepPercent
    };
  };

  const analyze = async (): Promise<void> => {
    if (!config || !videoPath || busy) return;
    setResult(null);
    setPlan(null);
    setProgress({ stage: "extracting", percent: 2, message: "Preparing script plan" });
    setMessage("Preparing script plan");
    try {
      const options = getOptions();
      if (!options) return;
      const nextPlan = await window.voicy.analyzeRoughCut(videoPath, options);
      setPlan(nextPlan);
      setMessage("Script plan ready for approval");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Rough cut analysis failed");
    }
  };

  const renderApproved = async (): Promise<void> => {
    if (!config || !videoPath || !plan || busy) return;
    setResult(null);
    setProgress({ stage: "cutting", percent: 2, message: "Preparing approved cut" });
    setMessage("Preparing approved cut");
    try {
      const options = getOptions();
      if (!options) return;
      const nextResult = await window.voicy.renderApprovedRoughCut(videoPath, options, plan.items);
      setResult(nextResult);
      setMessage("Approved rough cut created");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Rough cut generation failed");
    }
  };

  const updatePlanItem = (id: number, patch: Partial<RoughCutScriptItem>): void => {
    setPlan((current) => {
      if (!current) return current;
      return {
        ...current,
        items: current.items.map((item) => (item.id === id ? { ...item, ...patch } : item))
      };
    });
  };

  const setAllSelected = (selected: boolean): void => {
    setPlan((current) => (current ? { ...current, items: current.items.map((item) => ({ ...item, selected })) } : current));
  };

  if (!config) {
    return (
      <main className="settings-shell">
        <AppTopBar activeView="rough-cut" />
        <section className="panel full-panel">
          <div className="panel-title">
            <RefreshCw size={18} />
            <h2>Loading rough cut</h2>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="settings-shell">
      <AppTopBar activeView="rough-cut" />

      <header className="settings-header">
        <div>
          <div className="eyebrow">Rough Cut</div>
          <h1>Build a script from exact spoken soundbites, then cut the video to match it.</h1>
        </div>
      </header>

      <section className="roughcut-layout">
        <div className="roughcut-main">
          <section className="panel">
            <div className="panel-title">
              <Video size={18} />
              <h2>Source Video</h2>
            </div>
            <div className="path-box">
              <span>Selected file</span>
              <code>{videoPath || "No video selected"}</code>
            </div>
            <button className="primary-button" type="button" onClick={() => void pickVideo()} disabled={busy}>
              <FolderOpen size={17} />
              <span>Choose video</span>
            </button>
          </section>

          <section className="panel">
            <div className="panel-title">
              <BrainCircuit size={18} />
              <h2>Analysis</h2>
            </div>
            <label>
              Whisper chunk length (minutes)
              <input
                type="number"
                min={1}
                max={5}
                value={Math.min(config.roughCut.chunkMinutes, 5)}
                onChange={(event) => void updateRoughCut({ chunkMinutes: clampDecimal(Number(event.target.value), 1, 5) })}
              />
            </label>
            <label>
              Target keep (%)
              <input
                type="number"
                min={5}
                max={80}
                step={1}
                value={config.roughCut.targetKeepPercent}
                onChange={(event) => void updateRoughCut({ targetKeepPercent: clampDecimal(Number(event.target.value), 5, 80) })}
              />
            </label>
            <label>
              LM Studio model
              <select
                value={config.summaries.model}
                onChange={(event) => void updateConfig({ ...config, summaries: { ...config.summaries, model: event.target.value } })}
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
                onChange={(event) => void updateConfig({ ...config, summaries: { ...config.summaries, lmStudioBaseUrl: event.target.value } })}
              />
            </label>
            <div className="model-meta">
              <span>{config.local.modelId} Whisper</span>
              <span>{config.summaries.model || "No AI model selected"}</span>
            </div>
            <button className="secondary-button" type="button" onClick={() => void refreshLmModels()} disabled={busy}>
              <RefreshCw size={17} />
              <span>Refresh LM Studio models</span>
            </button>
            <div className="saved-row">
              <BrainCircuit size={16} />
              <span>{lmModelMessage}</span>
            </div>
          </section>

          <section className="panel">
            <div className="panel-title">
              <SlidersHorizontal size={18} />
              <h2>Cutting</h2>
            </div>
            <div className="time-grid blend-grid">
              <label>
                Cut pauses
                <input
                  type="number"
                  min={0}
                  max={20}
                  step={0.05}
                  value={config.roughCut.minPauseSeconds}
                  onChange={(event) => void updateRoughCut({ minPauseSeconds: clampDecimal(Number(event.target.value), 0, 20) })}
                />
              </label>
              <label>
                Silence dB
                <input
                  type="number"
                  min={-80}
                  max={-10}
                  step={1}
                  value={config.roughCut.silenceThresholdDb}
                  onChange={(event) => void updateRoughCut({ silenceThresholdDb: clampDecimal(Number(event.target.value), -80, -10) })}
                />
              </label>
              <label>
                Edge padding
                <input
                  type="number"
                  min={0}
                  max={5}
                  step={0.01}
                  value={config.roughCut.keepPaddingSeconds}
                  onChange={(event) => void updateRoughCut({ keepPaddingSeconds: clampDecimal(Number(event.target.value), 0, 5) })}
                />
              </label>
            </div>
            <label>
              Min clip
              <input
                type="number"
                min={0}
                max={60}
                step={0.05}
                value={config.roughCut.minClipSeconds}
                onChange={(event) => void updateRoughCut({ minClipSeconds: clampDecimal(Number(event.target.value), 0, 60) })}
              />
            </label>
            <label>
              ffmpeg
              <div className="inline-field">
                <input
                  value={config.videoSubtitles.ffmpegPath}
                  onChange={(event) => void updateConfig({ ...config, videoSubtitles: { ...config.videoSubtitles, ffmpegPath: event.target.value } })}
                />
                <button type="button" className="icon-button" onClick={() => void pickFfmpeg()} title="Choose ffmpeg.exe">
                  <FolderOpen size={17} />
                </button>
              </div>
            </label>
            <label>
              Output folder
              <div className="inline-field">
                <input
                  value={config.roughCut.outputDirectory}
                  placeholder="rough-cuts next to the video"
                  onChange={(event) => void updateRoughCut({ outputDirectory: event.target.value })}
                />
                <button type="button" className="icon-button" onClick={() => void pickOutputFolder()} title="Choose output folder">
                  <FolderOpen size={17} />
                </button>
              </div>
            </label>
            <div className={`action-tooltip ${analyzeDisabledReason ? "has-tooltip" : ""}`} data-tooltip={analyzeDisabledReason}>
              <button className="primary-button" type="button" onClick={() => void analyze()} disabled={!videoPath || busy || !config.summaries.model.trim()}>
                {busy ? <RefreshCw size={17} /> : <BrainCircuit size={17} />}
                <span>{busy ? "Building script" : "Build exact-word script"}</span>
              </button>
            </div>
          </section>
        </div>

        <aside className="panel roughcut-status-panel">
          <div className="panel-title">
            {plan ? <ListChecks size={18} /> : result ? <Check size={18} /> : <FileVideo size={18} />}
            <h2>{plan ? "Script Approval" : "Output"}</h2>
          </div>
          <div className="subtitle-progress">
            <div className="progress-bar">
              <span style={{ width: `${progress?.percent ?? (result ? 100 : 0)}%` }} />
            </div>
            <div className="saved-row">
              <FileVideo size={16} />
              <span>{message}</span>
            </div>
            <div className="model-meta">
              <span>{progress?.stage ?? "idle"}</span>
              {progress?.totalChunks ? <span>{progress.currentChunk ?? 0} of {progress.totalChunks}</span> : null}
            </div>
          </div>

          {plan ? (
            <div className="roughcut-script-review">
              <div className="model-meta">
                <span>{plan.items.filter((item) => item.selected).length} selected</span>
                <span>{formatDuration(getSelectedDuration(plan.items))}</span>
                <span>{formatDuration(plan.targetDurationMs)} target</span>
              </div>
              <div className="button-row">
                <button className="secondary-button" type="button" onClick={() => setScriptOpen(true)} disabled={!plan.items.some((item) => item.selected)}>
                  <Eye size={17} />
                  <span>Read script</span>
                </button>
                <button className="secondary-button" type="button" onClick={() => setAllSelected(false)}>
                  <ListChecks size={17} />
                  <span>Clear</span>
                </button>
              </div>
              <pre className="roughcut-script-preview">{formatPlainScript(plan.items)}</pre>
              <div className="roughcut-phrase-list">
                {plan.items.map((item) => (
                  <label className={`roughcut-phrase ${item.selected ? "selected" : ""}`} key={item.id}>
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(event) => updatePlanItem(item.id, { selected: event.target.checked })}
                    />
                    <div>
                      <div className="roughcut-phrase-meta">
                        <span>{formatTimestamp(item.startMs)} - {formatTimestamp(item.endMs)}</span>
                        <span>{formatDuration(Math.max(0, item.endMs - item.startMs))}</span>
                      </div>
                      <p>{item.text}</p>
                    </div>
                  </label>
                ))}
              </div>
              <button className="primary-button" type="button" onClick={() => void renderApproved()} disabled={busy || !plan.items.some((item) => item.selected)}>
                {busy ? <RefreshCw size={17} /> : <Scissors size={17} />}
                <span>{busy ? "Creating approved cut" : "Create approved cut"}</span>
              </button>
            </div>
          ) : result ? (
            <div className="result-list">
              <div className="path-box">
                <span>MP4</span>
                <code>{result.outputPath}</code>
                <button className="secondary-button compact-button" type="button" onClick={() => void window.voicy.revealRoughCutFile(result.outputPath)}>
                  <FolderOpen size={17} />
                  <span>Reveal MP4</span>
                </button>
              </div>
              <div className="path-box">
                <span>Edit decision JSON</span>
                <code>{result.edlPath}</code>
                <button className="secondary-button compact-button" type="button" onClick={() => void window.voicy.revealRoughCutFile(result.edlPath)}>
                  <FileJson size={17} />
                  <span>Reveal JSON</span>
                </button>
              </div>
              <div className="path-box">
                <span>Review transcript</span>
                <code>{result.transcriptPath}</code>
                <button className="secondary-button compact-button" type="button" onClick={() => void window.voicy.revealRoughCutFile(result.transcriptPath)}>
                  <FileText size={17} />
                  <span>Reveal TXT</span>
                </button>
              </div>
              <div className="model-meta">
                <span>{result.ranges.length} ranges</span>
                <span>{result.keptSegments} kept</span>
                <span>{result.removedSegments} removed</span>
              </div>
            </div>
          ) : (
            <div className="empty-recordings">
              <FileVideo size={18} />
              <span>No rough cut yet.</span>
            </div>
          )}
        </aside>
      </section>

      {scriptOpen && plan ? (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Selected script">
          <div className="script-modal">
            <div className="panel-title">
              <FileText size={18} />
              <h2>Selected Script</h2>
            </div>
            <pre>{formatPlainScript(plan.items)}</pre>
            <button className="primary-button" type="button" onClick={() => setScriptOpen(false)}>
              <Check size={17} />
              <span>Back to approval</span>
            </button>
          </div>
        </div>
      ) : null}
    </main>
  );
}

function clampDecimal(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Number(value.toFixed(2))));
}

function getSelectedDuration(items: RoughCutScriptItem[]): number {
  return items.filter((item) => item.selected).reduce((total, item) => total + Math.max(0, item.endMs - item.startMs), 0);
}

function formatPlainScript(items: RoughCutScriptItem[]): string {
  return items
    .filter((item) => item.selected)
    .map((item) => item.text)
    .join("\n\n");
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatTimestamp(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
