import type { JSX } from 'react';
import {
  Check,
  ClipboardPaste,
  Download,
  FileAudio,
  Film,
  FolderOpen,
  History,
  Link2,
  ListVideo,
  LoaderCircle,
  Play,
  Scissors,
  Settings2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  formatMediaTime,
  parseMediaTime,
  preferredMediaFormat,
  validateMediaUrl,
} from '../../../../shared/mediaDownload';
import type {
  AppConfig,
  JobSnapshot,
  MediaDownloadFormat,
  MediaDownloadHistoryEntry,
  MediaDownloadInfo,
  MediaDownloaderStatus,
} from '../../../../shared/types';
import { useJobs } from '../../shared/model/useJobs';
import styles from './DownloaderPage.module.scss';

export function DownloaderPage({ active }: { active: boolean }): JSX.Element {
  const [config, setConfig] = useState<AppConfig>();
  const [status, setStatus] = useState<MediaDownloaderStatus>();
  const [url, setUrl] = useState('');
  const [info, setInfo] = useState<MediaDownloadInfo>();
  const [videoId, setVideoId] = useState<string>();
  const [audioId, setAudioId] = useState<string>();
  const [start, setStart] = useState('00:00:00');
  const [end, setEnd] = useState('00:00:00');
  const [trim, setTrim] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [history, setHistory] = useState<MediaDownloadHistoryEntry[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [batchUrl, setBatchUrl] = useState('');
  const [batchCount, setBatchCount] = useState(10);
  const [batchFailures, setBatchFailures] = useState<{ title: string; message: string }[]>([]);
  const jobs = useJobs();
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const generation = useRef(0);
  const previewPath = useRef('');
  const player = useRef<HTMLVideoElement>(null);
  const startSeconds = parseMediaTime(start);
  const endSeconds = parseMediaTime(end);
  const rangeValid =
    startSeconds !== undefined &&
    endSeconds !== undefined &&
    endSeconds > startSeconds &&
    endSeconds <= (info?.durationSeconds ?? 0);
  const activeJobs = jobs.filter(
    (job) => job.feature === 'downloader' && (job.state === 'running' || job.state === 'queued')
  );
  const primaryJob = activeJobs.find((job) => ['download', 'batch', 'setup'].includes(job.operation));

  const reportError = (reason: unknown): void => {
    setMessage(
      reason instanceof Error
        ? reason.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
        : 'Something went wrong'
    );
    setError(true);
  };
  const refreshHistory = async (): Promise<void> => {
    setHistory(await window.voicy.listDownloadHistory());
  };

  useEffect(() => {
    let mounted = true;
    void Promise.all([window.voicy.getConfig(), window.voicy.getDownloaderStatus(), window.voicy.listDownloadHistory()])
      .then(([nextConfig, nextStatus, entries]) => {
        if (mounted) {
          setConfig(nextConfig);
          setStatus(nextStatus);
          setHistory(entries);
        }
      })
      .catch((reason) => {
        if (mounted) reportError(reason);
      });
    return () => {
      mounted = false;
      generation.current++;
    };
  }, []);

  useEffect(() => {
    if (!active) player.current?.pause();
  }, [active]);
  useEffect(
    () => () => {
      if (previewPath.current) void window.voicy.releaseDownloadPreview(previewPath.current).catch(() => undefined);
    },
    []
  );

  const cancelProbe = (): void => {
    for (const job of jobsRef.current)
      if (job.feature === 'downloader' && ['inspect', 'preview'].includes(job.operation) && job.state === 'running')
        void window.voicy.cancelJob(job.id);
  };
  const clearPreview = (): void => {
    player.current?.pause();
    setPreviewUrl('');
    if (previewPath.current) void window.voicy.releaseDownloadPreview(previewPath.current).catch(() => undefined);
    previewPath.current = '';
  };
  const changeUrl = (next: string): void => {
    generation.current++;
    cancelProbe();
    clearPreview();
    setUrl(next);
    setInfo(undefined);
    setVideoId(undefined);
    setAudioId(undefined);
    setInspecting(false);
    setPreviewing(false);
    setMessage('');
    setError(false);
    setTrim(false);
  };

  const loadPreview = async (sourceUrl: string, token: number): Promise<void> => {
    if (!status?.ffmpegAvailable) return;
    setPreviewing(true);
    try {
      const path = await window.voicy.prepareDownloadPreview(sourceUrl);
      if (token !== generation.current) {
        await window.voicy.releaseDownloadPreview(path);
        return;
      }
      const mediaUrl = await window.voicy.getMediaUrl(path);
      if (token !== generation.current) {
        await window.voicy.releaseDownloadPreview(path);
        return;
      }
      clearPreview();
      previewPath.current = path;
      setPreviewUrl(mediaUrl);
    } catch (reason) {
      if (token === generation.current) reportError(reason);
    } finally {
      if (token === generation.current) setPreviewing(false);
    }
  };

  const inspect = async (value = url): Promise<void> => {
    if (busy || !config) return;
    let sourceUrl: string;
    try {
      sourceUrl = validateMediaUrl(value);
    } catch (reason) {
      reportError(reason);
      return;
    }
    cancelProbe();
    clearPreview();
    const token = ++generation.current;
    setUrl(value);
    setInfo(undefined);
    setInspecting(true);
    setPreviewing(false);
    setMessage('');
    setError(false);
    setTrim(false);
    try {
      const next = await window.voicy.inspectDownloadUrl(sourceUrl);
      if (token !== generation.current) return;
      setInfo(next);
      setVideoId(preferredMediaFormat(next.videoFormats, 'video', config.downloader.preferredVideoHeight));
      setAudioId(preferredMediaFormat(next.audioFormats, 'audio', config.downloader.preferredAudioBitrate));
      setStart('00:00:00');
      setEnd(formatMediaTime(next.durationSeconds));
      void loadPreview(next.url, token);
    } catch (reason) {
      if (token === generation.current) reportError(reason);
    } finally {
      if (token === generation.current) setInspecting(false);
    }
  };

  const paste = async (): Promise<void> => {
    try {
      const value = await window.voicy.readDownloadClipboard();
      changeUrl(value);
      await inspect(value);
    } catch (reason) {
      reportError(reason);
    }
  };
  const updatePreferences = async (patch: Partial<AppConfig['downloader']>): Promise<void> => {
    try {
      const next = await window.voicy.patchConfig({ key: 'downloader', value: patch });
      setConfig(next);
      setStatus(await window.voicy.getDownloaderStatus());
    } catch (reason) {
      reportError(reason);
    }
  };
  const chooseFfmpeg = async (): Promise<void> => {
    try {
      const path = await window.voicy.pickFfmpegExecutable();
      if (path) {
        setConfig(await window.voicy.patchConfig({ key: 'videoSubtitles', value: { ffmpegPath: path } }));
        setStatus(await window.voicy.getDownloaderStatus());
      }
    } catch (reason) {
      reportError(reason);
    }
  };
  const install = async (): Promise<void> => {
    setBusy(true);
    setMessage('');
    setError(false);
    try {
      setStatus(await window.voicy.installDownloader());
      setConfig(await window.voicy.getConfig());
      setMessage('Downloader engine is ready');
    } catch (reason) {
      reportError(reason);
    } finally {
      setBusy(false);
    }
  };
  const download = async (): Promise<void> => {
    if (!info || busy || (!videoId && !audioId) || (trim && !rangeValid)) return;
    setBusy(true);
    setMessage('');
    setError(false);
    setBatchFailures([]);
    try {
      const entry = await window.voicy.downloadMedia({
        url: info.url,
        videoFormatId: videoId,
        audioFormatId: audioId,
        clip: trim ? { startSeconds: startSeconds!, endSeconds: endSeconds! } : undefined,
      });
      setMessage(`Saved ${entry.title}`);
    } catch (reason) {
      reportError(reason);
    } finally {
      setBusy(false);
      void refreshHistory().catch(reportError);
    }
  };
  const batch = async (): Promise<void> => {
    if (busy) return;
    try {
      validateMediaUrl(batchUrl);
    } catch (reason) {
      reportError(reason);
      return;
    }
    setBusy(true);
    setError(false);
    setMessage('');
    setBatchFailures([]);
    try {
      const result = await window.voicy.downloadRecentMedia(batchUrl, batchCount);
      setBatchFailures(result.failed);
      setMessage(
        `${result.completed.length} downloaded${result.failed.length ? ` · ${result.failed.length} failed` : ''}`
      );
      setError(result.failed.length > 0);
    } catch (reason) {
      reportError(reason);
    } finally {
      setBusy(false);
      void refreshHistory().catch(reportError);
    }
  };
  const playRange = (): void => {
    if (!player.current) return;
    player.current.currentTime = trim && startSeconds !== undefined ? startSeconds : 0;
    void player.current.play().catch(reportError);
  };
  const setRange = (kind: 'start' | 'end', seconds: number): void => {
    if (!info) return;
    const duration = Math.floor(info.durationSeconds);
    const value =
      kind === 'start' ? Math.min(seconds, (endSeconds ?? duration) - 1) : Math.max(seconds, (startSeconds ?? 0) + 1);
    if (kind === 'start') setStart(formatMediaTime(Math.max(0, value)));
    else setEnd(formatMediaTime(Math.min(duration, value)));
    setTrim(true);
    if (player.current) player.current.currentTime = value;
  };

  return (
    <main className={`settings-shell ${styles.page}`}>
      <header className={`settings-header ${styles.header}`}>
        <div>
          <h1>Downloader</h1>
        </div>
        <button className="secondary-button" onClick={() => void window.voicy.openDownloadFolder().catch(reportError)}>
          <FolderOpen size={17} /> Open downloads
        </button>
      </header>

      {message && (
        <div className={`${styles.notice} ${error ? styles.error : ''}`} role={error ? 'alert' : 'status'}>
          {error ? <X size={17} /> : <Check size={17} />}
          <span>{message}</span>
        </div>
      )}
      <div className={styles.layout}>
        <div className={styles.workspace}>
          <section className="panel">
            <div className={styles.sectionTitle}>
              <Link2 size={18} />
              <h2>Source link</h2>
              <span>YouTube · X · Instagram · Facebook · TikTok</span>
            </div>
            <form
              className={styles.linkForm}
              onSubmit={(event) => {
                event.preventDefault();
                void inspect();
              }}
            >
              <input
                aria-label="Video URL"
                placeholder="Paste a public video URL"
                value={url}
                disabled={busy}
                onChange={(event) => changeUrl(event.target.value)}
                onPaste={(event) => {
                  const value = event.clipboardData.getData('text').trim();
                  if (/^https?:\/\//i.test(value)) {
                    event.preventDefault();
                    changeUrl(value);
                    void inspect(value);
                  }
                }}
              />
              <button
                type="button"
                className="secondary-button"
                onClick={() => void paste()}
                disabled={busy || !config}
              >
                <ClipboardPaste size={16} /> Paste & check
              </button>
              <button type="submit" className="primary-button" disabled={busy || inspecting || !url.trim() || !config}>
                {inspecting ? <LoaderCircle className={styles.spinner} size={16} /> : <Link2 size={16} />} Check
              </button>
            </form>
          </section>

          <section className={`panel ${styles.previewPanel}`}>
            <div className={styles.sectionTitle}>
              <Scissors size={18} />
              <h2>Preview & range</h2>
              {info && <span>{formatMediaTime(info.durationSeconds)}</span>}
            </div>
            <div className={styles.mediaSurface}>
              {previewUrl ? (
                <video
                  ref={player}
                  src={previewUrl}
                  controls
                  preload="metadata"
                  onError={() => {
                    setPreviewUrl('');
                    setMessage('Preview could not play. You can still download the selected formats.');
                    setError(true);
                  }}
                  onTimeUpdate={() => {
                    if (trim && endSeconds !== undefined && player.current && player.current.currentTime >= endSeconds)
                      player.current.pause();
                  }}
                />
              ) : (
                <div className={styles.previewEmpty}>
                  {previewing ? <LoaderCircle size={30} className={styles.spinner} /> : <Film size={36} />}
                  <strong>
                    {inspecting
                      ? 'Checking your link…'
                      : previewing
                        ? 'Preparing your preview…'
                        : info
                          ? info.title
                          : 'Your video starts here'}
                  </strong>
                  <span>
                    {info
                      ? 'Downloads work with or without a preview.'
                      : 'Check a link to see formats and choose a clip.'}
                  </span>
                  {info && !previewing && status?.ffmpegAvailable && (
                    <button className="secondary-button" onClick={() => void loadPreview(info.url, generation.current)}>
                      <Play size={16} /> Load preview
                    </button>
                  )}
                </div>
              )}
            </div>
            {info && (
              <>
                <div className={styles.metadata}>
                  <strong title={info.title}>{info.title}</strong>
                  <span>{info.uploader || 'Public media'}</span>
                </div>
                <div className={styles.rangeHeader}>
                  <label>
                    <input
                      type="checkbox"
                      checked={trim}
                      disabled={busy || info.durationSeconds < 1}
                      onChange={(event) => setTrim(event.target.checked)}
                    />{' '}
                    Download a time range
                  </label>
                  <span>
                    {trim && rangeValid ? `${formatMediaTime(endSeconds! - startSeconds!)} selected` : 'Full length'}
                  </span>
                </div>
                {info.durationSeconds >= 1 && (
                  <div className={styles.rangeSliders}>
                    <label>
                      Start
                      <input
                        type="range"
                        aria-label="Clip start"
                        min={0}
                        max={Math.floor(info.durationSeconds)}
                        step={1}
                        value={startSeconds ?? 0}
                        disabled={busy}
                        onChange={(event) => setRange('start', Number(event.target.value))}
                      />
                    </label>
                    <label>
                      End
                      <input
                        type="range"
                        aria-label="Clip end"
                        min={0}
                        max={Math.floor(info.durationSeconds)}
                        step={1}
                        value={endSeconds ?? Math.floor(info.durationSeconds)}
                        disabled={busy}
                        onChange={(event) => setRange('end', Number(event.target.value))}
                      />
                    </label>
                  </div>
                )}
                <div className={styles.rangeFields}>
                  <label>
                    Start time
                    <input
                      value={start}
                      placeholder="00:00:00"
                      disabled={busy || !trim}
                      onChange={(event) => setStart(event.target.value)}
                      aria-invalid={trim && !rangeValid}
                    />
                  </label>
                  <label>
                    End time
                    <input
                      value={end}
                      placeholder="00:00:00"
                      disabled={busy || !trim}
                      onChange={(event) => setEnd(event.target.value)}
                      aria-invalid={trim && !rangeValid}
                    />
                  </label>
                  <button
                    className="secondary-button"
                    disabled={!previewUrl || (trim && !rangeValid)}
                    onClick={playRange}
                  >
                    <Play size={16} /> Play {trim ? 'range' : 'preview'}
                  </button>
                </div>
                {trim && !rangeValid && (
                  <p className={styles.validation}>Use HH:MM:SS. End must follow start and stay within the video.</p>
                )}
              </>
            )}
          </section>

          <section className="panel">
            <div className={styles.sectionTitle}>
              <Settings2 size={18} />
              <h2>Choose your formats</h2>
              <span>{info ? 'Select video, audio, or both' : 'Formats appear after checking a link'}</span>
            </div>
            <div className={styles.formatGrid}>
              <FormatPicker
                kind="video"
                formats={info?.videoFormats ?? []}
                selected={videoId}
                onSelect={setVideoId}
                disabled={busy}
              />
              <FormatPicker
                kind="audio"
                formats={info?.audioFormats ?? []}
                selected={audioId}
                onSelect={setAudioId}
                disabled={busy}
              />
            </div>
            <div className={styles.downloadBar}>
              <div>
                <strong>
                  {!videoId && audioId ? 'MP3 audio' : videoId && !audioId ? 'Silent video' : 'Video + audio'}
                </strong>
                <span>{trim ? 'Only the selected time range' : 'The full source, at your selected quality'}</span>
              </div>
              <button
                className="primary-button"
                onClick={() => void download()}
                disabled={busy || !info || (!videoId && !audioId) || (trim && !rangeValid)}
              >
                {busy && primaryJob?.operation === 'download' ? (
                  <LoaderCircle size={17} className={styles.spinner} />
                ) : (
                  <Download size={17} />
                )}{' '}
                Download{trim ? ' clip' : ''}
              </button>
            </div>
          </section>
        </div>

        <aside className={styles.sidebar}>
          <section className="panel">
            <div className={styles.sectionTitle}>
              <ListVideo size={18} />
              <h2>Recent videos</h2>
            </div>
            <p className={styles.muted}>
              Download the first N videos from a channel’s newest-first feed or a playlist in its listed order.
            </p>
            <label>
              Channel or playlist URL
              <input
                placeholder="https://youtube.com/@channel/videos"
                value={batchUrl}
                disabled={busy}
                onChange={(event) => setBatchUrl(event.target.value)}
              />
            </label>
            <div className={styles.batchControls}>
              <label>
                How many
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={batchCount}
                  disabled={busy}
                  onChange={(event) => setBatchCount(Number(event.target.value))}
                />
              </label>
              <button
                className="secondary-button"
                onClick={() => void batch()}
                disabled={
                  busy || !batchUrl.trim() || !Number.isInteger(batchCount) || batchCount < 1 || batchCount > 1000
                }
              >
                <Download size={16} /> Download recent
              </button>
            </div>
            <p className={styles.hint}>Uses your saved quality preferences.</p>
            {batchFailures.length > 0 && (
              <details className={styles.failures}>
                <summary>{batchFailures.length} items need attention</summary>
                {batchFailures.map((item, index) => (
                  <p key={index}>
                    <strong>{item.title}</strong>
                    <span>{item.message}</span>
                  </p>
                ))}
              </details>
            )}
          </section>

          <section className="panel">
            <div className={styles.sectionTitle}>
              <Settings2 size={18} />
              <h2>Downloader settings</h2>
            </div>
            <label>
              Preferred video quality
              <select
                value={config?.downloader.preferredVideoHeight ?? 1080}
                disabled={busy || !config}
                onChange={(event) => void updatePreferences({ preferredVideoHeight: Number(event.target.value) })}
              >
                {[0, 2160, 1440, 1080, 720, 480, 360].map((value) => (
                  <option key={value} value={value}>
                    {value ? `${value}p` : 'Best available'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Preferred audio bitrate
              <select
                value={config?.downloader.preferredAudioBitrate ?? 128}
                disabled={busy || !config}
                onChange={(event) => void updatePreferences({ preferredAudioBitrate: Number(event.target.value) })}
              >
                {[0, 320, 256, 192, 128, 96, 64].map((value) => (
                  <option key={value} value={value}>
                    {value ? `${value} kbps` : 'Best available'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Download folder
              <div className={styles.pathField}>
                <code title={status?.outputDirectory}>{status?.outputDirectory || 'Downloads / Voicy'}</code>
                <button
                  className="icon-button"
                  title="Choose download folder"
                  aria-label="Choose download folder"
                  disabled={busy}
                  onClick={() =>
                    void window.voicy
                      .pickDownloadFolder()
                      .then((path) => {
                        if (path) return updatePreferences({ outputDirectory: path });
                      })
                      .catch(reportError)
                  }
                >
                  <FolderOpen size={16} />
                </button>
              </div>
            </label>
            <details
              className={styles.engineSettings}
              open={!!status && (!status.engineVersion || !status.ffmpegAvailable || !status.javascriptRuntime)}
            >
              <summary>
                Download engine{' '}
                <span
                  className={
                    status?.engineVersion && status.ffmpegAvailable && status.javascriptRuntime
                      ? styles.ready
                      : styles.needsSetup
                  }
                >
                  {status?.engineVersion && status.ffmpegAvailable && status.javascriptRuntime
                    ? 'Ready'
                    : 'Check setup'}
                </span>
              </summary>
              <div className={styles.engineRow}>
                <span>yt-dlp</span>
                <code title={status?.enginePath}>{status?.engineVersion || 'Not found'}</code>
              </div>
              <div className={styles.engineRow}>
                <span>FFmpeg</span>
                <code>{status?.ffmpegAvailable ? 'Ready' : 'Not found'}</code>
              </div>
              <div className={styles.engineRow}>
                <span>YouTube runtime</span>
                <code>{status?.javascriptRuntime ? 'Ready' : 'Setup required'}</code>
              </div>
              <button
                className="secondary-button"
                disabled={busy || inspecting || previewing}
                onClick={() => void install()}
              >
                <Download size={16} /> {status?.engineVersion ? 'Update engine' : 'Install engine'}
              </button>
              <p className={styles.hint}>
                Installs yt-dlp and, when needed, the YouTube runtime. FFmpeg is shared with Voicy’s video tools.
              </p>
              <div className={styles.engineButtons}>
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() =>
                    void window.voicy
                      .pickDownloaderExecutable()
                      .then((path) => {
                        if (path) return updatePreferences({ ytDlpPath: path });
                      })
                      .catch(reportError)
                  }
                >
                  Choose yt-dlp
                </button>
                <button className="secondary-button" disabled={busy} onClick={() => void chooseFfmpeg()}>
                  Choose FFmpeg
                </button>
              </div>
            </details>
          </section>

          {activeJobs.length > 0 && (
            <section className="panel">
              <div className={styles.sectionTitle}>
                <LoaderCircle size={18} className={styles.spinner} />
                <h2>Activity</h2>
              </div>
              {activeJobs.map((job) => (
                <JobProgress key={job.id} job={job} onError={reportError} />
              ))}
            </section>
          )}
        </aside>
      </div>

      <section className={`panel ${styles.history}`}>
        <div className={styles.historyHeader}>
          <div className={styles.sectionTitle}>
            <History size={18} />
            <h2>Download history</h2>
            <span>{history.length} saved</span>
          </div>
          <input
            aria-label="Search download history"
            placeholder="Find a download…"
            value={historySearch}
            onChange={(event) => setHistorySearch(event.target.value)}
          />
        </div>
        {history.length ? (
          <div className={styles.historyList}>
            {history
              .filter((entry) => `${entry.title} ${entry.filePath}`.toLowerCase().includes(historySearch.toLowerCase()))
              .map((entry) => (
                <div key={entry.id} className={styles.historyItem}>
                  <div className={styles.fileIcon}>
                    {entry.mode === 'audio-only' ? <FileAudio size={21} /> : <Film size={21} />}
                  </div>
                  <div className={styles.historyCopy}>
                    <strong>{entry.title}</strong>
                    <span title={entry.filePath}>{entry.filePath}</span>
                  </div>
                  <span className={styles.badge}>
                    {entry.mode === 'audio-only' ? 'MP3' : entry.mode === 'video-only' ? 'Silent' : 'Video'}
                    {entry.clip ? ' · Clip' : ''}
                  </span>
                  <span className={styles.historyDate}>
                    {new Date(entry.createdAt).toLocaleDateString()}
                    <small>{fileSize(entry.sizeBytes)}</small>
                  </span>
                  <button
                    className="icon-button"
                    aria-label={`Show ${entry.title} in folder`}
                    title="Show in folder"
                    onClick={() => void window.voicy.showInFolder(entry.filePath).catch(reportError)}
                  >
                    <FolderOpen size={17} />
                  </button>
                </div>
              ))}
            {historySearch &&
              !history.some((entry) =>
                `${entry.title} ${entry.filePath}`.toLowerCase().includes(historySearch.toLowerCase())
              ) && <p className={styles.emptyHistory}>No matching downloads.</p>}
          </div>
        ) : (
          <div className={styles.emptyHistory}>
            <FolderOpen size={25} />
            <span>Your completed downloads will appear here.</span>
          </div>
        )}
      </section>
    </main>
  );
}

function FormatPicker({
  kind,
  formats,
  selected,
  onSelect,
  disabled,
}: {
  kind: 'video' | 'audio';
  formats: MediaDownloadFormat[];
  selected?: string;
  onSelect: (id: string | undefined) => void;
  disabled: boolean;
}): JSX.Element {
  return (
    <fieldset className={styles.formatPicker} disabled={disabled || !formats.length}>
      <legend>
        {kind === 'video' ? <Film size={16} /> : <FileAudio size={16} />}
        {kind === 'video' ? 'Video' : 'Audio'}
        <span>{formats.length} formats</span>
      </legend>
      <select
        aria-label={`${kind === 'video' ? 'Video' : 'Audio'} format`}
        value={selected ?? ''}
        onChange={(event) => onSelect(event.target.value || undefined)}
      >
        <option value="">{kind === 'video' ? 'No video · MP3 only' : 'No audio · silent video'}</option>
        {formats.map((format) => (
          <option key={format.id} value={format.id}>
            {kind === 'video'
              ? `${format.height || '?'}p${format.fps ? ` · ${format.fps} fps` : ''}`
              : `${format.bitrate ? `${Math.round(format.bitrate)} kbps` : 'Source audio'}`}
            {` · ${format.extension.toUpperCase()}`}
            {format.language ? ` · ${format.language}` : ''}
            {format.hasVideo && format.hasAudio ? ' · includes audio' : ''}
            {format.sizeBytes ? ` · ${fileSize(format.sizeBytes)}` : ''}
            {` [${format.id}]`}
          </option>
        ))}
      </select>
      <span className={styles.hint}>
        {kind === 'video' ? 'Disable video to save MP3 audio.' : 'Disable audio to save silent footage.'}
      </span>
    </fieldset>
  );
}

function JobProgress({ job, onError }: { job: JobSnapshot; onError: (error: unknown) => void }): JSX.Element {
  return (
    <div className={styles.job}>
      <div>
        <span>{job.status}</span>
        <button
          className="icon-button"
          aria-label={`Cancel ${job.operation}`}
          title="Cancel"
          onClick={() => void window.voicy.cancelJob(job.id).catch(onError)}
        >
          <X size={15} />
        </button>
      </div>
      <progress aria-label={`${job.operation} progress`} max={100} value={job.progress} />
    </div>
  );
}

function fileSize(bytes: number): string {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
