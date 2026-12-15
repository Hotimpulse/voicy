import { useEffect, useRef, useState } from 'react';
import { Check, Download, FolderOpen, Play, PersonStanding, RefreshCw, Settings2, Video, X } from 'lucide-react';
import type {
  CharacterReplacementSettings,
  CharacterReplacementStatus,
  CharacterReplacementRequest,
  CharacterReplacementResult,
} from '../../../../shared/characterReplacement';
import { useJobs } from '../../shared/model/useJobs';
import styles from './CharacterReplacementPage.module.scss';

export function CharacterReplacementPage() {
  const [settings, setSettings] = useState<CharacterReplacementSettings>();
  const [status, setStatus] = useState<CharacterReplacementStatus>();
  const [dirty, setDirty] = useState(false);
  const [sourcePath, setSource] = useState('');
  const [targetPath, setTarget] = useState('');
  const [portraitUrl, setPortraitUrl] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [startSeconds, setStart] = useState(0);
  const [durationSeconds, setDuration] = useState(5);
  const [videoDuration, setVideoDuration] = useState<number>();
  const [resolution, setResolution] = useState<CharacterReplacementRequest['resolution']>('480p');
  const [seed, setSeed] = useState(0);
  const [includeHats, setHats] = useState(false);
  const [useSourceAudio, setAudioGuidance] = useState(true);
  const [result, setResult] = useState<CharacterReplacementResult>();
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());
  const restoredRun = useRef('');
  const jobs = useJobs();
  const job = jobs.find(
    (item) => item.feature === 'character-replacement' && ['running', 'queued'].includes(item.state)
  );
  const run = status?.run;
  const protection = status?.memoryProtection;
  const busy = Boolean(pending || job || run?.state === 'running');
  const ready = Boolean(status?.ready && !dirty);
  const remainingDuration =
    videoDuration === undefined ? 3600 : Math.min(3600, Number((videoDuration - startSeconds).toFixed(3)));
  const background =
    status?.setupProgress?.state === 'running' && Date.now() - status.setupProgress.updatedAt < 180_000;
  useEffect(() => {
    let active = true;
    let polling = false;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (polling) return;
      polling = true;
      void window.voicy
        .getCharacterReplacementProgress()
        .then((progress) => {
          if (!active) return;
          setStatus((previous) => (previous ? { ...previous, ...progress } : previous));
          if (progress.run?.result && restoredRun.current !== progress.run.id) {
            restoredRun.current = progress.run.id;
            setResult(progress.run.result);
          }
        })
        .catch(() => {})
        .finally(() => {
          polling = false;
        });
    }, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (!background) return;
    const timer = setInterval(() => {
      void window.voicy
        .getCharacterReplacementStatus()
        .then(setStatus)
        .catch(() => {});
    }, 10_000);
    return () => clearInterval(timer);
  }, [background]);

  useEffect(() => {
    let active = true;
    void window.voicy
      .getCharacterReplacementStatus()
      .then((next) => {
        if (active) {
          setStatus(next);
          setSettings(next.settings);
          if (next.run?.request) {
            const draft = next.run.request;
            setSource(draft.sourcePath);
            setTarget(draft.targetPath);
            setStart(draft.startSeconds);
            setDuration(draft.durationSeconds);
            setResolution(draft.resolution);
            setSeed(draft.seed);
            setHats(draft.includeHats);
            setAudioGuidance(draft.useSourceAudio);
          }
          if (next.run?.result) {
            restoredRun.current = next.run.id;
            setResult(next.run.result);
          }
        }
      })
      .catch((failure) => {
        if (active) setError(failure.message);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    setPortraitUrl('');
    if (sourcePath)
      void window.voicy
        .getMediaUrl(sourcePath)
        .then((url) => {
          if (active) setPortraitUrl(url);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [sourcePath]);
  useEffect(() => {
    let active = true;
    setVideoDuration(undefined);
    if (targetPath)
      void window.voicy
        .getCharacterReplacementVideoDuration(targetPath)
        .then((duration) => {
          if (active) setVideoDuration(duration);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [targetPath]);
  useEffect(() => {
    let active = true;
    setVideoUrl('');
    const path = result?.outputPath || targetPath;
    if (path)
      void window.voicy
        .getMediaUrl(path)
        .then((url) => {
          if (active) setVideoUrl(url);
        })
        .catch(() => {});
    return () => {
      active = false;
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
    task('Choosing media', async () => {
      const path = await window.voicy.pickCharacterReplacementFile(kind);
      if (path) {
        if (kind === 'target') {
          const duration = await window.voicy.getCharacterReplacementVideoDuration(path);
          setStart(0);
          setDuration(Math.min(duration, 3600));
          setVideoDuration(duration);
        }
        (kind === 'source' ? setSource : setTarget)(path);
        setResult(undefined);
      }
    });
  const generate = (preview: boolean) =>
    task(preview ? 'Preparing a three-second preview' : 'Preparing character replacement', async () => {
      setResult(undefined);
      setResult(
        await window.voicy.generateCharacterReplacement({
          sourcePath,
          targetPath,
          startSeconds,
          durationSeconds,
          resolution,
          seed,
          preview,
          includeHats,
          useSourceAudio,
        })
      );
    });
  const resume = () =>
    task('Resuming saved render', async () => {
      if (!run) return;
      setResult(undefined);
      setResult(await window.voicy.resumeCharacterReplacement(run.id));
    });
  const reason = dirty
    ? 'Save local setup first.'
    : !ready
      ? 'Complete local setup and connect ComfyUI first.'
      : !sourcePath || !targetPath
        ? 'Choose a character picture and a driving video.'
        : !Number.isFinite(startSeconds) ||
            startSeconds < 0 ||
            !Number.isFinite(durationSeconds) ||
            durationSeconds < 2.5 ||
            durationSeconds > remainingDuration
          ? 'Choose a section of at least 2.5 seconds within the video.'
          : '';
  return (
    <div className={styles.shell}>
      <div className={styles.intro}>
        <span className={styles.badge}>
          <PersonStanding size={16} /> Openjutsu · MiniMax H3 · local GPU
        </span>
        <span>Picture + performance → new character</span>
      </div>
      {error || run?.error ? (
        <div className={styles.error} role="alert">
          {error || run?.error}
          {run?.segments.length ? <p>{run.segments.length} completed clip(s) kept. Open them below.</p> : null}
        </div>
      ) : null}
      {!error && status?.setupProgress?.state === 'error' ? (
        <div className={styles.error} role="alert">
          Local setup stopped: {status.setupProgress.message} Use Install / repair to resume.
        </div>
      ) : null}
      <div className={styles.grid}>
        <div className={styles.stack}>
          <section className={`panel ${styles.panel}`}>
            <div className="panel-title">
              <PersonStanding size={18} />
              <h2>1. Choose your character and video</h2>
            </div>
            <div className={styles.inputs}>
              <div className={styles.source}>
                <div className={styles.portrait}>
                  {portraitUrl ? <img src={portraitUrl} alt="Replacement character" /> : <PersonStanding size={32} />}
                </div>
                <div>
                  <strong>Character picture</strong>
                  <p>A clear view of the character and outfit</p>
                  <button
                    className="secondary-button compact-button"
                    disabled={busy}
                    onClick={() => void pick('source')}
                  >
                    <FolderOpen size={15} />
                    {sourcePath ? 'Change character' : 'Choose character'}
                  </button>
                </div>
              </div>
              <div className={styles.file}>
                <strong>Driving video</strong>
                <p>{targetPath ? basename(targetPath) : 'The main person supplies the movement'}</p>
                <button className="secondary-button compact-button" disabled={busy} onClick={() => void pick('target')}>
                  <Video size={15} />
                  {targetPath ? 'Change video' : 'Choose video'}
                </button>
              </div>
            </div>
            <p className={styles.help}>
              Replaces the main person in the selected section. Start with one clearly visible person and a short clip.
              Original audio is kept in the exported video.
            </p>
          </section>
          <section className={`panel ${styles.panel}`}>
            <div className="panel-title">
              <Video size={18} />
              <h2>2. Set the video section</h2>
            </div>
            <div className={styles.controls}>
              <label>
                Start time (seconds)
                <input
                  type="number"
                  min={0}
                  step={0.1}
                  value={startSeconds}
                  disabled={busy}
                  onChange={(event) => {
                    const start = Number(event.target.value);
                    setStart(start);
                    if (videoDuration !== undefined)
                      setDuration((duration) =>
                        Math.min(duration, Math.max(0, Number((videoDuration - start).toFixed(3))))
                      );
                  }}
                />
              </label>
              <label>
                Duration (seconds)
                <input
                  type="number"
                  min={2.5}
                  max={remainingDuration}
                  step={0.001}
                  value={durationSeconds}
                  disabled={busy}
                  onChange={(event) => setDuration(Number(event.target.value))}
                />
              </label>
              <label>
                Resolution
                <select
                  value={resolution}
                  disabled={busy}
                  onChange={(event) => setResolution(event.target.value as typeof resolution)}
                >
                  <option value="480p">480p · start here</option>
                  <option value="576p">576p</option>
                  <option value="736p">736p · more memory</option>
                </select>
              </label>
            </div>
            {videoDuration !== undefined ? (
              <div className={styles.savedClips}>
                <button
                  className="secondary-button compact-button"
                  disabled={busy}
                  onClick={() => {
                    setStart(0);
                    setDuration(Math.min(videoDuration, 3600));
                  }}
                >
                  Use full video
                </button>
                <small className={styles.help}>
                  {videoDuration.toFixed(2)} seconds total{videoDuration > 3600 ? ' · up to 60 minutes per render' : ''}
                </small>
              </div>
            ) : null}
            <details>
              <summary>Generation options</summary>
              <div className={styles.options}>
                <label>
                  Seed
                  <input
                    type="number"
                    min={0}
                    max={4294967295}
                    value={seed}
                    disabled={busy}
                    onChange={(event) => setSeed(Number(event.target.value))}
                  />
                </label>
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={includeHats}
                    disabled={busy}
                    onChange={(event) => setHats(event.target.checked)}
                  />
                  Include the original person's hat in the replacement area
                </label>
                <label className={styles.checkbox}>
                  <input
                    type="checkbox"
                    checked={useSourceAudio}
                    disabled={busy}
                    onChange={(event) => setAudioGuidance(event.target.checked)}
                  />
                  Match speaking / singing to the source audio
                </label>
              </div>
            </details>
            <p className={styles.help}>
              Source audio guides mouth movement. Turning it off mutes H3 and asks for no speaking or singing; the
              exported soundtrack is always preserved. Longer selections render sequentially in clips of at most six
              seconds, then join.
            </p>
          </section>
          <section className={`panel ${styles.panel}`}>
            <div className="panel-title">
              <Settings2 size={18} />
              <h2>Local setup</h2>
              <button
                className="secondary-button compact-button"
                disabled={busy}
                onClick={() =>
                  void task('Checking setup', async () => {
                    setStatus(await window.voicy.getCharacterReplacementStatus());
                  })
                }
              >
                <RefreshCw size={14} />
                Refresh
              </button>
            </div>
            <div className={styles.diagnostic}>
              <span>{status?.diagnostic || 'Checking local ComfyUI…'}</span>
              {status?.ready ? <Check size={18} /> : null}
            </div>
            {status?.missingNodes.length ? (
              <p className={styles.help}>Missing nodes: {status.missingNodes.join(', ')}</p>
            ) : null}
            <div className={styles.setupActions}>
              <button
                className="secondary-button"
                disabled={busy || background || dirty || !settings}
                onClick={() =>
                  void task('Installing local H3 dependencies', async () => {
                    setStatus(await window.voicy.installCharacterReplacement());
                  })
                }
              >
                <Download size={15} />
                Install / repair dependencies
              </button>
              <button
                className="secondary-button"
                disabled={busy || dirty || !settings || status?.connected}
                onClick={() =>
                  void task('Starting local ComfyUI', async () => {
                    setStatus(await window.voicy.startCharacterReplacementEngine());
                  })
                }
              >
                <Play size={15} />
                Start protected ComfyUI
              </button>
            </div>
            <details>
              <summary>Models and folders</summary>
              <div className={styles.modelList}>
                {status?.models.map((model) => (
                  <div key={model.key}>
                    <span>
                      {model.installed ? '✓' : '○'}{' '}
                      <a href={model.sourceUrl} target="_blank" rel="noreferrer">
                        {model.title}
                      </a>
                    </span>
                    <small>
                      {(model.bytes / 1024 ** 3).toFixed(1)} GB · {model.revision.slice(0, 8)}
                    </small>
                  </div>
                ))}
              </div>
              <div className={styles.options}>
                {settings &&
                  (['comfyPath', 'modelDirectory', 'outputDirectory'] as const).map((key) => (
                    <label key={key}>
                      {
                        {
                          comfyPath: 'Existing ComfyUI folder',
                          modelDirectory: 'Shared model folder',
                          outputDirectory: 'Video output folder',
                        }[key]
                      }
                      <div className={styles.inline}>
                        <input
                          value={settings[key]}
                          disabled={busy}
                          onChange={(event) => {
                            setSettings({ ...settings, [key]: event.target.value });
                            setDirty(true);
                          }}
                        />
                        <button
                          className="secondary-button compact-button"
                          aria-label={`Choose ${key}`}
                          disabled={busy}
                          onClick={() =>
                            void task('Choosing a folder', async () => {
                              const path = await window.voicy.pickCharacterReplacementFile(key);
                              if (path) {
                                setSettings({ ...settings, [key]: path });
                                setDirty(true);
                              }
                            })
                          }
                        >
                          <FolderOpen size={15} />
                        </button>
                      </div>
                    </label>
                  ))}
                <button
                  className="secondary-button"
                  disabled={busy || !dirty || !settings}
                  onClick={() =>
                    void task('Saving setup', async () => {
                      setSettings(await window.voicy.saveCharacterReplacementSettings(settings!));
                      setDirty(false);
                      setStatus(await window.voicy.getCharacterReplacementStatus());
                    })
                  }
                >
                  Save local setup
                </button>
              </div>
            </details>
          </section>
        </div>
        <section className={`panel ${styles.output}`}>
          <div className="panel-title">
            <Play size={18} />
            <h2>{result ? (result.preview ? 'Character preview' : 'Generated video') : 'Video preview'}</h2>
          </div>
          <div className={styles.video}>
            {videoUrl ? (
              <video key={videoUrl} src={videoUrl} controls preload="metadata" />
            ) : (
              <div>
                <PersonStanding size={42} />
                <p>Your character in the scene</p>
                <small>Choose a picture and video to get started</small>
              </div>
            )}
          </div>
          {result ? (
            <button className="secondary-button" onClick={() => void window.voicy.showInFolder(result.outputPath)}>
              <FolderOpen size={15} />
              Show generated video
            </button>
          ) : null}
          <div className={styles.actions}>
            <button className="secondary-button" disabled={busy || Boolean(reason)} onClick={() => void generate(true)}>
              <Play size={15} />
              Preview 3 seconds
            </button>
            <button className="primary-button" disabled={busy || Boolean(reason)} onClick={() => void generate(false)}>
              <Video size={15} />
              Generate video
            </button>
          </div>
          {reason ? <small className={styles.help}>{reason}</small> : null}
          {run ? (
            <div className={styles.renderProgress} aria-live="polite">
              <strong>{run.stage}</strong>
              <progress aria-label="Estimated overall render progress" value={run.percent} max={100} />
              <div className={styles.metrics}>
                <span>
                  Overall estimate <b>{run.percent.toFixed(1)}%</b>
                </span>
                <span>
                  Clip{' '}
                  <b>
                    {run.segmentIndex} / {run.segmentCount}
                  </b>
                </span>
                <span>
                  Saved{' '}
                  <b>
                    {run.completedSeconds.toFixed(1)} / {run.totalSeconds.toFixed(1)} s
                  </b>
                </span>
                <span>
                  Elapsed{' '}
                  <b>{formatTime(run.state === 'running' ? (now - run.startedAt) / 1000 : run.elapsedSeconds)}</b>
                </span>
                <span>
                  {run.state === 'completed'
                    ? 'Finished'
                    : run.state !== 'running'
                      ? 'Stopped'
                      : run.percent >= 97
                        ? 'Finalizing export'
                        : run.etaSeconds === undefined
                          ? 'Time remaining: estimating after first clip'
                          : `About ${formatTime(Math.max(0, run.etaSeconds - (now - run.updatedAt) / 1000))} remaining`}
                </span>
                {run.stageStartedAt && run.state === 'running' ? (
                  <span>
                    Stage elapsed <b>{formatTime((now - run.stageStartedAt) / 1000)}</b>
                  </span>
                ) : null}
              </div>
              {run.stagePercent !== undefined && run.state === 'running' ? (
                <small>
                  Current stage: {run.stagePercent.toFixed(0)}%
                  {run.stageEtaSeconds !== undefined
                    ? ` · about ${formatTime(run.stageEtaSeconds)} for this stage`
                    : ''}
                </small>
              ) : null}
              {protection ? (
                <small>
                  Available RAM: {(protection.availableBytes / 1024 ** 3).toFixed(1)} GiB · ComfyUI commit limit:{' '}
                  {(protection.limitBytes / 1024 ** 3).toFixed(1)} GiB
                  {' · '}OS protection target: 2 GiB (stops early at 4 GiB headroom)
                </small>
              ) : null}
              {run.diagnosticPath ? (
                <button
                  className="secondary-button compact-button"
                  onClick={() => void window.voicy.showInFolder(run.diagnosticPath!)}
                >
                  <FolderOpen size={14} /> Show crash log
                </button>
              ) : null}
              {run.request && ['error', 'cancelled', 'interrupted'].includes(run.state) ? (
                <>
                  <button className="primary-button" disabled={busy || dirty} onClick={() => void resume()}>
                    <RefreshCw size={15} /> Resume render
                  </button>
                  <small>
                    Keeps saved clips. Reconnects to the previous render or continues with the remaining clips.
                  </small>
                </>
              ) : null}
              {run.segments.length ? (
                <details>
                  <summary>Saved clips ({run.segments.length})</summary>
                  <div className={styles.savedClips}>
                    {run.segments.map((clip, index) => (
                      <button
                        key={clip.outputPath}
                        className="secondary-button compact-button"
                        onClick={() => {
                          setResult(clip);
                          setVideoUrl('');
                        }}
                      >
                        <Play size={14} /> Clip {index + 1} · {clip.durationSeconds.toFixed(1)} s
                      </button>
                    ))}
                  </div>
                </details>
              ) : null}
            </div>
          ) : null}
          {busy || background ? (
            <div className={styles.status} aria-live="polite">
              {!run || run.state !== 'running' ? (
                <>
                  <strong>{job?.status || pending || status?.setupProgress?.message}</strong>
                  <progress value={job?.progress ?? status?.setupProgress?.percent} max={100} />
                </>
              ) : null}
              {job ? (
                <button className="secondary-button compact-button" onClick={() => void window.voicy.cancelJob(job.id)}>
                  <X size={14} />
                  Cancel job
                </button>
              ) : null}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
function basename(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}
function formatTime(seconds: number): string {
  const rounded = Math.max(0, Math.round(seconds));
  return rounded >= 3600
    ? `${Math.floor(rounded / 3600)}h ${Math.floor((rounded % 3600) / 60)}m`
    : `${Math.floor(rounded / 60)}m ${rounded % 60}s`;
}
