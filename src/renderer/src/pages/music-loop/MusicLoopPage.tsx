import {
  Check,
  Clock3,
  FileAudio,
  FolderOpen,
  Music2,
  RefreshCw,
  SlidersHorizontal,
  TimerReset,
  Wand2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppConfig, MusicLoopProgress, MusicLoopResult } from '../../../../shared/types';
import { AppTopBar } from '../../widgets/app/AppTopBar';

export function MusicLoopPage(): JSX.Element {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [audioPath, setAudioPath] = useState('');
  const [timecode, setTimecode] = useState('00;13;48;24');
  const [progress, setProgress] = useState<MusicLoopProgress | null>(null);
  const [result, setResult] = useState<MusicLoopResult | null>(null);
  const [message, setMessage] = useState('Ready');
  const busy = progress?.stage === 'probing' || progress?.stage === 'looping' || progress?.stage === 'writing';

  useEffect(() => {
    if (!window.voicy) return undefined;
    void window.voicy.getConfig().then((nextConfig) => {
      setConfig(nextConfig);
      setTimecode(formatConfigTimecode(nextConfig));
    });
    const offProgress = window.voicy.onMusicLoopProgress((nextProgress) => {
      setProgress(nextProgress);
      setMessage(nextProgress.message);
    });
    return () => offProgress();
  }, []);

  const updateConfig = async (next: AppConfig): Promise<void> => {
    setConfig(next);
    setTimecode(formatConfigTimecode(next));
    let saved = config ?? next;
    if (!config || JSON.stringify(config.musicLoop) !== JSON.stringify(next.musicLoop)) {
      saved = await window.voicy.patchConfig({ key: 'musicLoop', value: next.musicLoop });
    }
    if (!config || JSON.stringify(config.videoSubtitles) !== JSON.stringify(next.videoSubtitles)) {
      saved = await window.voicy.patchConfig({ key: 'videoSubtitles', value: next.videoSubtitles });
    }
    setConfig(saved);
  };

  const updateMusicLoop = async (patch: Partial<AppConfig['musicLoop']>): Promise<void> => {
    if (!config) return;
    await updateConfig({ ...config, musicLoop: { ...config.musicLoop, ...patch } });
  };

  const pickAudio = async (): Promise<void> => {
    const path = await window.voicy.pickAudioFile();
    if (path) {
      setAudioPath(path);
      setResult(null);
      setMessage('Song selected');
    }
  };

  const pickOutputFolder = async (): Promise<void> => {
    if (!config) return;
    const path = await window.voicy.pickMusicOutputFolder();
    if (path) await updateMusicLoop({ outputDirectory: path });
  };

  const pickFfmpeg = async (): Promise<void> => {
    if (!config) return;
    const path = await window.voicy.pickFfmpegExecutable();
    if (path) await updateConfig({ ...config, videoSubtitles: { ...config.videoSubtitles, ffmpegPath: path } });
  };

  const openOutputFolder = async (): Promise<void> => {
    const outputFolder = config?.musicLoop.outputDirectory.trim();
    if (outputFolder) await window.voicy.openFolder(outputFolder);
    else if (audioPath) await window.voicy.showInFolder(audioPath);
  };

  const applyTimecode = async (value: string): Promise<void> => {
    if (!config) return;
    const parsed = parsePremiereTimecode(value, config.musicLoop.frameRate);
    if (!parsed) {
      setTimecode(formatConfigTimecode(config));
      setMessage('Use HH;MM;SS;FF');
      return;
    }
    await updateMusicLoop(parsed);
    setMessage('Duration set');
  };

  const generate = async (): Promise<void> => {
    if (!config || !audioPath || busy) return;
    setResult(null);
    setProgress({ stage: 'probing', percent: 2, message: 'Preparing music loop' });
    setMessage('Preparing music loop');
    try {
      const nextResult = await window.voicy.generateMusicLoop(audioPath, {
        outputDirectory: config.musicLoop.outputDirectory,
        durationSeconds: getConfigDurationSeconds(config),
        fadeInSeconds: config.musicLoop.fadeInSeconds,
        fadeOutSeconds: config.musicLoop.fadeOutSeconds,
        crossfadeSeconds: config.musicLoop.crossfadeSeconds,
      });
      setResult(nextResult);
      setMessage('Music bed created');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Music extension failed');
    }
  };

  if (!config) {
    return (
      <main className="settings-shell">
        <AppTopBar activeView="music-loop" />
        <section className="panel full-panel">
          <div className="panel-title">
            <RefreshCw size={18} />
            <h2>Loading music loop</h2>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="settings-shell">
      <AppTopBar activeView="music-loop" />

      <header className="settings-header">
        <div>
          <div className="eyebrow">Music Loop</div>
          <h1>Extend a song to an exact edit length.</h1>
        </div>
      </header>

      <section className="music-layout">
        <div className="music-main">
          <section className="panel">
            <div className="panel-title">
              <Music2 size={18} />
              <h2>Source Song</h2>
            </div>
            <div className="path-box">
              <span>Selected file</span>
              <code>{audioPath || 'No song selected'}</code>
            </div>
            <button className="primary-button" type="button" onClick={() => void pickAudio()} disabled={busy}>
              <FolderOpen size={17} />
              <span>Choose audio</span>
            </button>
          </section>

          <section className="panel">
            <div className="panel-title">
              <Clock3 size={18} />
              <h2>Target Length</h2>
            </div>
            <label>
              Premiere timecode
              <div className="inline-field timecode-field">
                <input
                  value={timecode}
                  onChange={(event) => setTimecode(event.target.value)}
                  onBlur={(event) => void applyTimecode(event.target.value)}
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => void applyTimecode(timecode)}
                  title="Apply timecode"
                >
                  <TimerReset size={17} />
                </button>
              </div>
            </label>
            <div className="time-grid">
              <label>
                Minutes
                <input
                  type="number"
                  min={0}
                  max={1440}
                  value={config.musicLoop.targetMinutes}
                  onChange={(event) =>
                    void updateMusicLoop({ targetMinutes: clampInteger(Number(event.target.value), 0, 1440) })
                  }
                />
              </label>
              <label>
                Seconds
                <input
                  type="number"
                  min={0}
                  max={59}
                  value={config.musicLoop.targetSeconds}
                  onChange={(event) =>
                    void updateMusicLoop({ targetSeconds: clampInteger(Number(event.target.value), 0, 59) })
                  }
                />
              </label>
              <label>
                Timecode frames
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, Math.round(config.musicLoop.frameRate) - 1)}
                  value={config.musicLoop.targetFrames}
                  onChange={(event) =>
                    void updateMusicLoop({
                      targetFrames: clampInteger(
                        Number(event.target.value),
                        0,
                        Math.max(0, Math.round(config.musicLoop.frameRate) - 1)
                      ),
                    })
                  }
                />
              </label>
              <label>
                Timecode FPS
                <select
                  value={config.musicLoop.frameRate}
                  onChange={(event) => void updateMusicLoop({ frameRate: Number(event.target.value), targetFrames: 0 })}
                >
                  <option value={23.976}>23.976</option>
                  <option value={24}>24</option>
                  <option value={25}>25</option>
                  <option value={29.97}>29.97</option>
                  <option value={30}>30</option>
                  <option value={50}>50</option>
                  <option value={59.94}>59.94</option>
                  <option value={60}>60</option>
                </select>
              </label>
            </div>
            <div className="model-meta">
              <span>{formatDuration(getConfigDurationSeconds(config))}</span>
              <span>48 kHz WAV</span>
            </div>
          </section>

          <section className="panel">
            <div className="panel-title">
              <SlidersHorizontal size={18} />
              <h2>Blend</h2>
            </div>
            <div className="time-grid blend-grid">
              <label>
                Fade in
                <input
                  type="number"
                  min={0}
                  max={120}
                  step={0.1}
                  value={config.musicLoop.fadeInSeconds}
                  onChange={(event) =>
                    void updateMusicLoop({ fadeInSeconds: clampDecimal(Number(event.target.value), 0, 120) })
                  }
                />
              </label>
              <label>
                Fade out
                <input
                  type="number"
                  min={0}
                  max={120}
                  step={0.1}
                  value={config.musicLoop.fadeOutSeconds}
                  onChange={(event) =>
                    void updateMusicLoop({ fadeOutSeconds: clampDecimal(Number(event.target.value), 0, 120) })
                  }
                />
              </label>
              <label>
                Loop blend
                <input
                  type="number"
                  min={0}
                  max={30}
                  step={0.1}
                  value={config.musicLoop.crossfadeSeconds}
                  onChange={(event) =>
                    void updateMusicLoop({ crossfadeSeconds: clampDecimal(Number(event.target.value), 0, 30) })
                  }
                />
              </label>
            </div>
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
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => void pickFfmpeg()}
                  title="Choose ffmpeg.exe"
                >
                  <FolderOpen size={17} />
                </button>
              </div>
            </label>
            <label>
              Output folder
              <div className="inline-field">
                <input
                  value={config.musicLoop.outputDirectory}
                  placeholder="Same folder as the song"
                  onChange={(event) => void updateMusicLoop({ outputDirectory: event.target.value })}
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => void pickOutputFolder()}
                  title="Choose output folder"
                >
                  <FolderOpen size={17} />
                </button>
              </div>
            </label>
            <button
              className="secondary-button compact-button"
              type="button"
              onClick={() => void openOutputFolder()}
              disabled={!config.musicLoop.outputDirectory.trim() && !audioPath}
            >
              <FolderOpen size={17} />
              <span>Open output folder</span>
            </button>
            <button
              className="primary-button"
              type="button"
              onClick={() => void generate()}
              disabled={!audioPath || busy || getConfigDurationSeconds(config) <= 0}
            >
              {busy ? <RefreshCw size={17} /> : <Wand2 size={17} />}
              <span>{busy ? 'Generating music bed' : 'Generate exact-length WAV'}</span>
            </button>
          </section>
        </div>

        <aside className="panel music-status-panel">
          <div className="panel-title">
            {result ? <Check size={18} /> : <FileAudio size={18} />}
            <h2>Output</h2>
          </div>
          <div className="subtitle-progress">
            <div className="progress-bar">
              <span style={{ width: `${progress?.percent ?? (result ? 100 : 0)}%` }} />
            </div>
            <div className="saved-row">
              <FileAudio size={16} />
              <span>{message}</span>
            </div>
            <div className="model-meta">
              <span>{progress?.stage ?? 'idle'}</span>
              <span>{formatDuration(getConfigDurationSeconds(config))}</span>
            </div>
          </div>

          {result ? (
            <div className="result-list">
              <div className="path-box">
                <span>WAV</span>
                <code>{result.outputPath}</code>
                <button
                  className="secondary-button compact-button"
                  type="button"
                  onClick={() => void window.voicy.revealGeneratedMusicLoop(result.outputPath)}
                >
                  <FolderOpen size={17} />
                  <span>Reveal WAV</span>
                </button>
              </div>
              <div className="model-meta">
                <span>{result.copies} copies</span>
                <span>{formatDuration(result.sourceDurationSeconds)} source</span>
                <span>{result.crossfadeSeconds.toFixed(1)}s loop blend</span>
              </div>
            </div>
          ) : (
            <div className="empty-recordings">
              <FileAudio size={18} />
              <span>No music bed yet.</span>
            </div>
          )}
        </aside>
      </section>
    </main>
  );
}

function getConfigDurationSeconds(config: AppConfig): number {
  const { targetMinutes, targetSeconds, targetFrames, frameRate } = config.musicLoop;
  return targetMinutes * 60 + targetSeconds + targetFrames / Math.max(1, frameRate);
}

function parsePremiereTimecode(
  value: string,
  frameRate: number
): Pick<AppConfig['musicLoop'], 'targetMinutes' | 'targetSeconds' | 'targetFrames'> | null {
  const match = value.trim().match(/^(\d{1,2})[:;](\d{1,2})[:;](\d{1,2})[:;](\d{1,2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const frames = Number(match[4]);
  const maxFrame = Math.max(0, Math.round(frameRate) - 1);
  if (
    [hours, minutes, seconds, frames].some((part) => !Number.isFinite(part)) ||
    minutes > 59 ||
    seconds > 59 ||
    frames > maxFrame
  )
    return null;
  return {
    targetMinutes: hours * 60 + minutes,
    targetSeconds: seconds,
    targetFrames: frames,
  };
}

function formatConfigTimecode(config: AppConfig): string {
  const { targetMinutes, targetSeconds, targetFrames } = config.musicLoop;
  const hours = Math.floor(targetMinutes / 60);
  const minutes = targetMinutes % 60;
  return `${pad(hours)};${pad(minutes)};${pad(targetSeconds)};${pad(targetFrames)}`;
}

function formatDuration(durationSeconds: number): string {
  const totalSeconds = Math.floor(durationSeconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const millis = Math.round((durationSeconds - totalSeconds) * 1000);
  const main = hours > 0 ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  return millis > 0 ? `${main}.${String(millis).padStart(3, '0')}` : main;
}

function clampInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampDecimal(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Number(value.toFixed(2))));
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
