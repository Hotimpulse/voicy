import type { JSX } from 'react';
import { AudioWaveform, Download, FolderOpen, ListMusic, RefreshCw, Square, Wand2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  SOUND_EFFECTS_MODELS,
  type SoundEffectsFormat,
  type SoundEffectsModelId,
  type SoundEffectsRunResult,
  type SoundEffectsStatus,
} from '../../../../shared/soundEffects';
import { useJobs } from '../../shared/model/useJobs';
import styles from './SoundEffectsPage.module.scss';

const STATE_LABELS = {
  ready: 'Ready',
  'needs-weights': 'Needs download',
  'not-installed': 'Not installed',
  gated: 'Gated: needs your Hugging Face access',
} as const;

function errorMessage(caught: unknown): string {
  return caught instanceof Error
    ? caught.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    : String(caught);
}

export function SoundEffectsPage(): JSX.Element {
  const [status, setStatus] = useState<SoundEffectsStatus | null>(null);
  const [model, setModel] = useState<SoundEffectsModelId>('mmaudio');
  const [prompt, setPrompt] = useState('');
  const [negativePrompt, setNegativePrompt] = useState('music, speech, voice');
  const [duration, setDuration] = useState(4);
  const [seed, setSeed] = useState('');
  const [variations, setVariations] = useState(2);
  const [format, setFormat] = useState<SoundEffectsFormat>('wav');
  const [listPath, setListPath] = useState('');
  const [batchModels, setBatchModels] = useState<SoundEffectsModelId[]>(['mmaudio', 'audiogen']);
  const [priorities, setPriorities] = useState<string[]>(['P1']);
  const [maxClips, setMaxClips] = useState('');
  const [result, setResult] = useState<SoundEffectsRunResult | null>(null);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const jobs = useJobs();
  const running = jobs.find(
    (job) => job.feature === 'sound-effects' && (job.state === 'running' || job.state === 'queued')
  );
  const info = useMemo(() => SOUND_EFFECTS_MODELS.find((item) => item.id === model)!, [model]);
  const modelStatus = status?.models.find((item) => item.id === model);
  const busy = pending || Boolean(running);
  const batchReady =
    batchModels.length > 0 &&
    batchModels.every((id) => status?.models.find((item) => item.id === id)?.state === 'ready');

  const refresh = useCallback(async (): Promise<void> => {
    if (!window.voicy) return;
    setStatus(await window.voicy.getSoundEffectsStatus());
  }, []);

  useEffect(() => {
    void refresh().catch((caught) => setError(errorMessage(caught)));
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    const outputs = result?.outputs ?? [];
    void Promise.all(outputs.map(async (path) => [path, await window.voicy.getMediaUrl(path)] as const))
      .then((pairs) => {
        if (!cancelled) setMediaUrls(Object.fromEntries(pairs));
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [result]);

  const run = async (
    work: () => Promise<SoundEffectsRunResult | SoundEffectsStatus | void>,
    clearResult = false
  ): Promise<void> => {
    if (busy) return;
    setError('');
    setPending(true);
    if (clearResult) setResult(null);
    try {
      const value = await work();
      if (value && 'outputs' in value) setResult(value);
      else if (value) setStatus(value);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      await refresh().catch((caught) => setError((current) => current || errorMessage(caught)));
      setPending(false);
    }
  };

  const chooseModel = (id: SoundEffectsModelId): void => {
    const next = SOUND_EFFECTS_MODELS.find((item) => item.id === id)!;
    setModel(id);
    setDuration((current) => Math.min(next.maxSeconds, Math.max(next.minSeconds, current)));
  };

  const generate = (): Promise<void> =>
    run(
      () =>
        window.voicy.generateSoundEffects({
          model,
          prompt,
          negativePrompt,
          durationSeconds: duration,
          seed: seed.trim() ? Number(seed) : undefined,
          variations,
          format,
        }),
      true
    );

  const runBatch = (): Promise<void> =>
    run(
      () =>
        window.voicy.runSoundEffectsBatch({
          models: batchModels,
          listPath,
          priorities,
          maxClips: maxClips.trim() ? Number(maxClips) : undefined,
          format,
        }),
      true
    );

  const toggle = <T extends string>(values: T[], value: T): T[] =>
    values.includes(value) ? values.filter((item) => item !== value) : [...values, value];

  const chooseFolder = async (purpose: 'root' | 'output'): Promise<void> => {
    const path = await window.voicy.pickSoundEffectsFolder(purpose);
    if (!path) return;
    await window.voicy.saveSoundEffectsSettings(purpose === 'root' ? { root: path } : { outputDirectory: path });
    await refresh();
  };

  const refreshStatus = async (): Promise<void> => {
    setRefreshing(true);
    try {
      await refresh();
      setError('');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <main className="settings-shell">
      <header className="settings-header">
        <div>
          <h1>Sound effects</h1>
        </div>
      </header>

      <section className="music-layout">
        <div className="music-main">
          <section className={`panel ${styles.stackPanel}`}>
            <div className="panel-title">
              <AudioWaveform size={18} />
              <h2>Model</h2>
            </div>
            <div className={styles.models} role="group" aria-label="Sound effects model">
              {SOUND_EFFECTS_MODELS.map((item) => {
                const state = status?.models.find((entry) => entry.id === item.id)?.state;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-control="card"
                    className={styles.model}
                    aria-pressed={model === item.id}
                    onClick={() => chooseModel(item.id)}
                  >
                    <strong>{item.title}</strong>
                    <span className={styles.state} data-state={state}>
                      {state ? STATE_LABELS[state] : 'Checking installation…'}
                    </span>
                    <small>
                      {item.sampleRate / 1000} kHz {item.channels === 2 ? 'stereo' : 'mono'} · up to {item.maxSeconds} s
                      · about {item.approxVramGb} GB VRAM · {item.downloadGb} GB download
                    </small>
                  </button>
                );
              })}
            </div>
            <p className={styles.licence}>
              Licence: {info.licence}. <a href={info.licenceUrl}>Model page</a>
            </p>
            {modelStatus?.missingFiles?.length && modelStatus.state === 'needs-weights' ? (
              <p className={styles.hint}>
                Download required: {modelStatus.missingFiles.length} missing or damaged file(s), including{' '}
                {modelStatus.missingFiles[0]}. Existing files will be reused.
              </p>
            ) : null}
            {modelStatus?.state === 'gated' ? (
              <p className={styles.hint}>
                Accept access on the <a href={info.licenceUrl}>Hugging Face model page</a>, then sign in on this PC.{' '}
                <a href="#docs/sound-effects">Setup instructions</a>
              </p>
            ) : null}
            <div className="button-row">
              <button
                className="secondary-button compact-button"
                type="button"
                disabled={busy || !modelStatus}
                onClick={() => void run(() => window.voicy.installSoundEffectsModel(model))}
              >
                <Download size={17} />
                <span>
                  {modelStatus?.state === 'ready'
                    ? 'Repair download'
                    : modelStatus?.environmentInstalled
                      ? `Download ${info.title}`
                      : `Install ${info.title}`}
                </span>
              </button>
              <button
                className="secondary-button compact-button"
                type="button"
                disabled={busy || refreshing}
                onClick={() => void refreshStatus()}
              >
                <RefreshCw size={17} />
                <span>{refreshing ? 'Checking…' : 'Refresh status'}</span>
              </button>
            </div>
          </section>

          <section className={`panel ${styles.stackPanel}`}>
            <div className="panel-title">
              <Wand2 size={18} />
              <h2>Generate</h2>
            </div>
            <label>
              Prompt
              <textarea
                rows={3}
                value={prompt}
                placeholder="A log dropped onto glowing campfire embers, sparks crackling"
                onChange={(event) => setPrompt(event.target.value)}
              />
            </label>
            <label>
              Negative prompt
              <input
                value={info.supportsNegativePrompt ? negativePrompt : ''}
                disabled={!info.supportsNegativePrompt}
                placeholder={info.supportsNegativePrompt ? 'Sounds to avoid' : `${info.title} has no negative prompt`}
                onChange={(event) => setNegativePrompt(event.target.value)}
              />
            </label>
            <div className="time-grid">
              <label>
                Seconds
                <input
                  type="number"
                  min={info.minSeconds}
                  max={info.maxSeconds}
                  step={0.5}
                  value={duration}
                  onChange={(event) =>
                    setDuration(
                      Math.min(
                        info.maxSeconds,
                        Math.max(info.minSeconds, Number(event.target.value) || info.minSeconds)
                      )
                    )
                  }
                />
              </label>
              <label>
                Seed
                <input
                  inputMode="numeric"
                  value={seed}
                  placeholder="Random"
                  onChange={(event) => setSeed(event.target.value.replace(/\D/g, '').slice(0, 10))}
                />
              </label>
              <label>
                Variations
                <input
                  type="number"
                  min={1}
                  max={8}
                  value={variations}
                  onChange={(event) =>
                    setVariations(Math.min(8, Math.max(1, Math.round(Number(event.target.value) || 1))))
                  }
                />
              </label>
              <label>
                Format
                <select value={format} onChange={(event) => setFormat(event.target.value as SoundEffectsFormat)}>
                  <option value="wav">WAV (24-bit)</option>
                  <option value="flac">FLAC</option>
                </select>
              </label>
            </div>
            <button
              className="primary-button"
              type="button"
              disabled={!prompt.trim() || busy || modelStatus?.state !== 'ready'}
              onClick={() => void generate()}
            >
              {busy ? <RefreshCw size={17} /> : <Wand2 size={17} />}
              <span>{busy ? 'Working…' : `Generate with ${info.title}`}</span>
            </button>
            {modelStatus && modelStatus.state !== 'ready' ? (
              <p className={styles.hint}>Install or download {info.title} above to start generating.</p>
            ) : null}
          </section>

          <section className={`panel ${styles.stackPanel}`}>
            <div className="panel-title">
              <ListMusic size={18} />
              <h2>Batch from a sound list</h2>
            </div>
            <div className="path-box">
              <span>List</span>
              <code>{listPath || 'No list chosen'}</code>
            </div>
            <button
              className="secondary-button compact-button"
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const path = await window.voicy.pickSoundEffectsList();
                  if (path) setListPath(path);
                })
              }
            >
              <FolderOpen size={17} />
              <span>Choose sound list</span>
            </button>
            <fieldset className={styles.choices} disabled={busy}>
              <legend>Models (one output folder each)</legend>
              <div className={styles.choiceGrid}>
                {SOUND_EFFECTS_MODELS.map((item) => (
                  <label key={item.id}>
                    <input
                      type="checkbox"
                      checked={batchModels.includes(item.id)}
                      onChange={() => setBatchModels((current) => toggle(current, item.id))}
                    />{' '}
                    {item.title}
                  </label>
                ))}
              </div>
            </fieldset>
            {!batchReady ? (
              <p className={styles.hint}>Every selected model must be ready before running a batch.</p>
            ) : null}
            <fieldset className={styles.choices} disabled={busy}>
              <legend>Priorities</legend>
              <div className={styles.choiceGrid}>
                {['P1', 'P2', 'P3'].map((item) => (
                  <label key={item}>
                    <input
                      type="checkbox"
                      checked={priorities.includes(item)}
                      onChange={() => setPriorities((current) => toggle(current, item))}
                    />{' '}
                    {item}
                  </label>
                ))}
              </div>
            </fieldset>
            <label>
              Stop after (clips, resume later)
              <input
                inputMode="numeric"
                value={maxClips}
                placeholder="All"
                onChange={(event) => setMaxClips(event.target.value.replace(/\D/g, '').slice(0, 5))}
              />
            </label>
            <button
              className="primary-button"
              type="button"
              disabled={!listPath || !batchReady || busy}
              onClick={() => void runBatch()}
            >
              <ListMusic size={17} />
              <span>Run batch</span>
            </button>
          </section>

          <section className={`panel ${styles.stackPanel}`}>
            <div className="panel-title">
              <FolderOpen size={18} />
              <h2>Folders</h2>
            </div>
            <div className="path-box">
              <span>Models</span>
              <code>{status?.root ?? '…'}</code>
            </div>
            <button
              className="secondary-button compact-button"
              type="button"
              disabled={busy}
              onClick={() => void run(() => chooseFolder('root'))}
            >
              <FolderOpen size={17} />
              <span>Change models folder</span>
            </button>
            <div className="path-box">
              <span>Output</span>
              <code>{status?.outputDirectory ?? '…'}</code>
            </div>
            <button
              className="secondary-button compact-button"
              type="button"
              disabled={busy}
              onClick={() => void run(() => chooseFolder('output'))}
            >
              <FolderOpen size={17} />
              <span>Change output folder</span>
            </button>
            <button
              className="secondary-button compact-button"
              type="button"
              onClick={() =>
                void run(async () => {
                  await window.voicy.openSoundEffectsOutput();
                })
              }
            >
              <FolderOpen size={17} />
              <span>Open output folder</span>
            </button>
          </section>
        </div>

        <aside className={`panel music-status-panel ${styles.stackPanel}`}>
          <div className="panel-title">
            <AudioWaveform size={18} />
            <h2>Output</h2>
          </div>
          <div className="subtitle-progress">
            {busy || result ? (
              <div
                className="progress-bar"
                role="progressbar"
                aria-label="Sound generation progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={running?.progress ?? (result ? 100 : undefined)}
              >
                <span style={{ width: `${running?.progress ?? (result ? 100 : 0)}%` }} />
              </div>
            ) : null}
            <div className="saved-row" aria-live="polite">
              <span>
                {running
                  ? running.status
                  : busy
                    ? 'Starting…'
                    : error
                      ? 'Could not complete the request'
                      : result
                        ? `${result.outputs.length} new clip(s)`
                        : 'Ready to generate'}
              </span>
            </div>
            {running ? (
              <button
                className="secondary-button compact-button"
                type="button"
                onClick={() =>
                  void window.voicy.cancelJob(running.id).catch((caught) => setError(errorMessage(caught)))
                }
              >
                <Square size={17} />
                <span>Cancel</span>
              </button>
            ) : null}
          </div>
          {error ? (
            <p className={styles.error} role="alert">
              {error}
            </p>
          ) : null}
          {result?.warnings.length ? <p className={styles.error}>{result.warnings.join('\n')}</p> : null}
          {result && result.outputs.length ? (
            <ul className={styles.clips}>
              {result.outputs.map((path) => (
                <li key={path}>
                  {mediaUrls[path] ? <audio controls src={mediaUrls[path]} preload="none" /> : null}
                  <code>{path}</code>
                  <button
                    className="secondary-button compact-button"
                    type="button"
                    onClick={() => void window.voicy.showInFolder(path)}
                  >
                    <FolderOpen size={17} />
                    <span>Show in folder</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="empty-recordings">
              <AudioWaveform size={18} />
              <span>{result ? `Nothing new; ${result.skipped} clip(s) were already done.` : 'No sounds yet.'}</span>
            </div>
          )}
        </aside>
      </section>
    </main>
  );
}
