import { useEffect, useState } from 'react';
import { Check, Download, FolderOpen, Play, RefreshCw, ScanFace, Settings2, Video, X } from 'lucide-react';
import {
  faceSwapModels,
  type FaceSwapModel,
  type FaceSwapRequest,
  type FaceSwapResult,
  type FaceSwapSettings,
  type FaceSwapStatus,
} from '../../../../shared/faceSwap';
import { useJobs } from '../../shared/model/useJobs';
import styles from './FaceSwapPage.module.scss';

export function FaceSwapPage() {
  const [settings, setSettings] = useState<FaceSwapSettings>();
  const [status, setStatus] = useState<FaceSwapStatus>();
  const [dirty, setDirty] = useState(false);
  const [model, setModel] = useState<FaceSwapModel>('hyperswap_1a_256');
  const [sourcePath, setSource] = useState('');
  const [targetPath, setTarget] = useState('');
  const [portraitUrl, setPortraitUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [selection, setSelection] = useState<FaceSwapRequest['selection']>('reference');
  const [facePosition, setFacePosition] = useState(0);
  const [startSeconds, setStartSeconds] = useState(0);
  const [pixelBoost, setPixelBoost] = useState<256 | 512>(256);
  const [result, setResult] = useState<FaceSwapResult>();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const jobs = useJobs();
  const job = jobs.find(
    (item) => item.feature === 'face-swap' && (item.state === 'running' || item.state === 'queued')
  );
  const busy = Boolean(pending || job);
  const selected = faceSwapModels.find((item) => item.id === model)!;
  const ready = Boolean(status?.cudaAvailable && status.models.find((item) => item.id === model)?.ready && !dirty);

  useEffect(() => {
    let mounted = true;
    setPending('Checking local engine');
    void window.voicy
      .getFaceSwapSettings()
      .then((next) => {
        if (mounted) setSettings(next);
        return window.voicy.getFaceSwapStatus();
      })
      .then((next) => {
        if (mounted) setStatus(next);
      })
      .catch((failure) => {
        if (mounted) setError(String(failure.message ?? failure));
      })
      .finally(() => {
        if (mounted) setPending('');
      });
    return () => {
      mounted = false;
    };
  }, []);
  useEffect(() => {
    let mounted = true;
    setPortraitUrl('');
    if (sourcePath)
      void window.voicy
        .getMediaUrl(sourcePath)
        .then((url) => {
          if (mounted) setPortraitUrl(url);
        })
        .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [sourcePath]);
  useEffect(() => {
    let mounted = true;
    setVideoUrl('');
    const path = result?.outputPath || targetPath;
    if (path)
      void window.voicy
        .getMediaUrl(path)
        .then((url) => {
          if (mounted) setVideoUrl(url);
        })
        .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [targetPath, result]);

  const task = async (label: string, work: () => Promise<void>) => {
    setPending(label);
    setError('');
    try {
      await work();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setPending('');
    }
  };
  const pick = (kind: 'source' | 'target') =>
    task('Choosing a file', async () => {
      const path = await window.voicy.pickFaceSwapFile(kind);
      if (!path) return;
      if (kind === 'source') setSource(path);
      else setTarget(path);
      setResult(undefined);
    });
  const render = (preview: boolean) =>
    task(preview ? 'Preparing preview' : 'Preparing render', async () => {
      setResult(undefined);
      setResult(
        await window.voicy.generateFaceSwap({
          sourcePath,
          targetPath,
          model,
          selection,
          facePosition,
          startSeconds,
          preview,
          pixelBoost,
        })
      );
    });
  const refresh = () =>
    task('Checking local engine', async () => {
      setStatus(await window.voicy.getFaceSwapStatus());
    });
  const install = () =>
    task(`Installing ${selected.title}`, async () => {
      setStatus(await window.voicy.installFaceSwapModel(model));
    });
  const patch = (key: keyof FaceSwapSettings, value: string) => {
    setSettings((current) => (current ? { ...current, [key]: value } : current));
    setDirty(true);
  };
  const pickFolder = (key: 'root' | 'outputDirectory') =>
    task('Choosing a folder', async () => {
      const path = await window.voicy.pickFaceSwapFile(key === 'root' ? 'root' : 'output');
      if (path) patch(key, path);
    });
  const reason = dirty
    ? 'Save setup first.'
    : !ready
      ? 'Install the selected model and check CUDA status.'
      : !sourcePath || !targetPath
        ? 'Choose a portrait and target video.'
        : '';

  return (
    <div className={styles.shell}>
      <div className={styles.intro}>
        <span className={styles.badge}>
          <ScanFace size={15} /> FaceFusion · local NVIDIA GPU
        </span>
        <span>No subscription or API key</span>
      </div>
      {error ? (
        <div className={styles.error} role="alert">
          {error}
        </div>
      ) : null}
      <div className={styles.grid}>
        <div className={styles.stack}>
          <section className={`panel ${styles.panel}`}>
            <div className="panel-title">
              <ScanFace size={18} />
              <h2>1. Choose your clips</h2>
            </div>
            <div className={styles.inputs}>
              <div className={styles.source}>
                <div className={styles.portrait}>
                  {portraitUrl ? <img src={portraitUrl} alt="Source face" /> : <ScanFace size={32} />}
                </div>
                <div>
                  <strong>Source face</strong>
                  <p>A clear portrait with one face</p>
                  <button
                    className="secondary-button compact-button"
                    disabled={busy}
                    onClick={() => void pick('source')}
                  >
                    <FolderOpen size={15} />
                    {sourcePath ? 'Change portrait' : 'Choose portrait'}
                  </button>
                </div>
              </div>
              <div className={styles.file}>
                <strong>Target video</strong>
                <p>{targetPath ? basename(targetPath) : 'MP4, MOV, MKV and other common formats'}</p>
                <button className="secondary-button compact-button" disabled={busy} onClick={() => void pick('target')}>
                  <Video size={15} />
                  {targetPath ? 'Change video' : 'Choose video'}
                </button>
              </div>
            </div>
            {sourcePath ? (
              <small className={styles.path} title={sourcePath}>
                {sourcePath}
              </small>
            ) : null}
            {targetPath ? (
              <small className={styles.path} title={targetPath}>
                {targetPath}
              </small>
            ) : null}
          </section>
          <section className={`panel ${styles.panel}`}>
            <div className="panel-title">
              <Settings2 size={18} />
              <h2>2. Pick a model</h2>
            </div>
            <div className={styles.models} aria-label="Face swap model">
              {faceSwapModels.map((item) => (
                <button
                  key={item.id}
                  className={styles.model}
                  data-control="card"
                  aria-pressed={model === item.id}
                  disabled={busy}
                  onClick={() => setModel(item.id)}
                >
                  <strong>
                    {item.title}
                    {model === item.id ? <Check size={15} /> : null}
                  </strong>
                  <span>{item.description}</span>
                  <small>{item.license}</small>
                  <small className={styles.modelState}>
                    {!dirty && status?.models.find((entry) => entry.id === item.id)?.ready
                      ? 'Downloaded'
                      : 'Download required'}
                  </small>
                </button>
              ))}
            </div>
            <div className={styles.installRow}>
              <span>
                {ready ? (
                  <>
                    <Check size={15} /> Ready on CUDA
                  </>
                ) : (
                  'Download a model once, then process locally.'
                )}
              </span>
              <button
                className="secondary-button compact-button"
                disabled={busy || dirty}
                onClick={() => void install()}
              >
                <Download size={15} />
                {ready ? 'Install / repair' : 'Install selected model'}
              </button>
            </div>
            <div className={styles.controls}>
              <label>
                Target faces
                <select
                  value={selection}
                  disabled={busy}
                  onChange={(event) => setSelection(event.target.value as typeof selection)}
                >
                  <option value="reference">Track reference face</option>
                  <option value="one">Largest face in each frame</option>
                  <option value="many">All faces</option>
                </select>
              </label>
              <label>
                Reference face index
                <input
                  type="number"
                  min="0"
                  max="99"
                  value={facePosition}
                  disabled={busy || selection !== 'reference'}
                  onChange={(event) => setFacePosition(Number(event.target.value))}
                />
              </label>
              <label>
                Start time (seconds)
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={startSeconds}
                  disabled={busy}
                  onChange={(event) => setStartSeconds(Number(event.target.value))}
                />
              </label>
              <label>
                Face detail
                <select
                  value={pixelBoost}
                  disabled={busy}
                  onChange={(event) => setPixelBoost(Number(event.target.value) as 256 | 512)}
                >
                  <option value="256">256 px · faster</option>
                  <option value="512">512 px · more detail</option>
                </select>
              </label>
            </div>
            <p className={styles.help}>
              {selection === 'reference'
                ? 'Face 0 is the largest face at the start time. Tracking follows its likeness through the video.'
                : selection === 'one'
                  ? 'Uses the largest detected face separately in every frame.'
                  : 'Replaces every detected face with the source portrait.'}{' '}
              Start at 0 to render the full video.
            </p>
          </section>
          <details className={`panel ${styles.setup}`}>
            <summary>
              <Settings2 size={16} />
              Setup & storage{dirty ? <small>Unsaved changes</small> : null}
            </summary>
            {settings ? (
              <div className={styles.setupFields}>
                {(['root', 'outputDirectory', 'pythonPath'] as const).map((key) => (
                  <label key={key}>
                    {key === 'root'
                      ? 'Model root'
                      : key === 'outputDirectory'
                        ? 'Output folder'
                        : 'Bootstrap Python executable'}
                    <div className={styles.inline}>
                      <input
                        value={settings[key]}
                        disabled={busy}
                        onChange={(event) => patch(key, event.target.value)}
                      />
                      {key !== 'pythonPath' ? (
                        <button
                          className="icon-button"
                          disabled={busy}
                          aria-label={`Choose ${key === 'root' ? 'model root' : 'output folder'}`}
                          onClick={() => void pickFolder(key)}
                        >
                          <FolderOpen size={16} />
                        </button>
                      ) : null}
                    </div>
                  </label>
                ))}
                <p className={styles.help}>
                  Requires Git, FFmpeg and curl. uv installs an isolated Python 3.12 environment. Model files stay
                  inside the model root.
                </p>
                <button
                  className="secondary-button compact-button"
                  disabled={busy || !dirty}
                  onClick={() =>
                    void task('Saving setup', async () => {
                      setSettings(await window.voicy.saveFaceSwapSettings(settings));
                      setDirty(false);
                      setStatus(undefined);
                      setStatus(await window.voicy.getFaceSwapStatus());
                    })
                  }
                >
                  Save setup
                </button>
              </div>
            ) : (
              <p>Loading setup…</p>
            )}
          </details>
        </div>
        <section className={`panel ${styles.output}`}>
          <div className="panel-title">
            <Play size={18} />
            <h2>3. Preview & export</h2>
          </div>
          <div className={styles.video}>
            {videoUrl ? (
              <video
                key={videoUrl}
                src={videoUrl}
                controls
                preload="metadata"
                aria-label={result ? 'Face swap output' : 'Original target video'}
              />
            ) : (
              <div>
                <Video size={42} />
                <p>Your video preview appears here</p>
                <small>Choose a portrait and a target video to begin.</small>
              </div>
            )}
          </div>
          <p className={styles.help}>
            {result
              ? `${result.preview ? '3 second preview' : 'Rendered video'} · ${basename(result.outputPath)}`
              : 'Original target video · Preview renders up to 3 seconds from your start time.'}
          </p>
          <div className={styles.actions}>
            <button
              className="secondary-button"
              disabled={busy || Boolean(reason)}
              title={reason}
              onClick={() => void render(true)}
            >
              <Play size={17} />
              Preview 3 seconds
            </button>
            <button
              className="primary-button"
              disabled={busy || Boolean(reason)}
              title={reason}
              onClick={() => void render(false)}
            >
              <ScanFace size={17} />
              Render video
            </button>
          </div>
          <div className={styles.status} role="status" aria-live="polite">
            <strong>
              {job?.status ||
                pending ||
                (result ? 'Export complete' : ready ? 'Ready to swap' : 'Set up your local engine')}
            </strong>
            {busy ? (
              <progress aria-label="Face swap progress" />
            ) : (
              <span>{reason || 'Audio is preserved. Each export is saved as a new MP4.'}</span>
            )}
            {job ? (
              <button
                className="secondary-button compact-button"
                onClick={() =>
                  void task('Cancelling job', async () => {
                    await window.voicy.cancelJob(job.id);
                  })
                }
              >
                <X size={15} />
                Cancel job
              </button>
            ) : null}
          </div>
          {result ? (
            <button
              className="secondary-button compact-button"
              onClick={() =>
                void task('Opening output', async () => {
                  await window.voicy.showInFolder(result.outputPath);
                })
              }
            >
              <FolderOpen size={16} />
              Show exported video
            </button>
          ) : null}
          <div className={styles.diagnostic}>
            <span>{status?.diagnostic || 'Engine status has not been checked.'}</span>
            <button
              className="icon-button"
              aria-label="Refresh engine status"
              disabled={busy || dirty}
              onClick={() => void refresh()}
            >
              <RefreshCw size={15} />
            </button>
          </div>
          <p className={styles.help}>
            Use a face you have permission to use. HyperSwap uses ResearchRAIL; InSwapper is for non-commercial
            research.
          </p>
        </section>
      </div>
    </div>
  );
}

function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}
