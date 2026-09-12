import { Captions, Check, FileText, FolderOpen, RefreshCw, Scissors, Video } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppConfig, VideoSubtitleProgress, VideoSubtitleResult } from '../../../../shared/types';
import { AppTopBar } from '../../widgets/app/AppTopBar';

export function VideoSubtitlesPage(): JSX.Element {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [videoPath, setVideoPath] = useState('');
  const [progress, setProgress] = useState<VideoSubtitleProgress | null>(null);
  const [result, setResult] = useState<VideoSubtitleResult | null>(null);
  const [message, setMessage] = useState('Ready');
  const busy = progress?.stage === 'extracting' || progress?.stage === 'transcribing' || progress?.stage === 'writing';
  const generateDisabledReason = !videoPath ? 'Choose a source video before generating subtitle files.' : '';

  useEffect(() => {
    if (!window.voicy) return undefined;
    void window.voicy.getConfig().then(setConfig);
    const offProgress = window.voicy.onVideoSubtitleProgress((nextProgress) => {
      setProgress(nextProgress);
      setMessage(nextProgress.message);
    });
    return () => offProgress();
  }, []);

  const updateConfig = async (next: AppConfig): Promise<void> => {
    setConfig(next);
    setConfig(await window.voicy.patchConfig({ key: 'videoSubtitles', value: next.videoSubtitles }));
  };

  const pickVideo = async (): Promise<void> => {
    const path = await window.voicy.pickSubtitleVideoFile();
    if (path) {
      setVideoPath(path);
      setResult(null);
      setMessage('Video selected');
    }
  };

  const pickOutputFolder = async (): Promise<void> => {
    if (!config) return;
    const path = await window.voicy.pickSubtitleOutputFolder();
    if (path) await updateConfig({ ...config, videoSubtitles: { ...config.videoSubtitles, outputDirectory: path } });
  };

  const pickFfmpeg = async (): Promise<void> => {
    if (!config) return;
    const path = await window.voicy.pickFfmpegExecutable();
    if (path) await updateConfig({ ...config, videoSubtitles: { ...config.videoSubtitles, ffmpegPath: path } });
  };

  const openOutputFolder = async (): Promise<void> => {
    const outputFolder = config?.videoSubtitles.outputDirectory.trim();
    if (outputFolder) await window.voicy.openFolder(outputFolder);
    else if (videoPath) await window.voicy.showInFolder(videoPath);
  };

  const generate = async (): Promise<void> => {
    if (!config || !videoPath || busy) return;
    setResult(null);
    setProgress({ stage: 'extracting', percent: 2, message: 'Preparing video' });
    setMessage('Preparing video');
    try {
      const nextResult = await window.voicy.generateVideoSubtitles(videoPath, {
        outputDirectory: config.videoSubtitles.outputDirectory,
        chunkMinutes: config.videoSubtitles.chunkMinutes,
        maxSubtitleChars: config.videoSubtitles.maxSubtitleChars,
      });
      setResult(nextResult);
      setMessage('Subtitle files created');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Subtitle generation failed');
    }
  };

  if (!config) {
    return (
      <main className="settings-shell">
        <AppTopBar activeView="video-subtitles" />
        <section className="panel full-panel">
          <div className="panel-title">
            <RefreshCw size={18} />
            <h2>Loading video subtitles</h2>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="settings-shell">
      <AppTopBar activeView="video-subtitles" />

      <header className="settings-header">
        <div>
          <div className="eyebrow">Video Subs</div>
          <h1>Create edit-ready subtitle files.</h1>
        </div>
      </header>

      <section className="video-layout">
        <div className="video-main">
          <section className="panel">
            <div className="panel-title">
              <Video size={18} />
              <h2>Source Video</h2>
            </div>
            <div className="path-box">
              <span>Selected file</span>
              <code>{videoPath || 'No video selected'}</code>
            </div>
            <button className="primary-button" type="button" onClick={() => void pickVideo()} disabled={busy}>
              <FolderOpen size={17} />
              <span>Choose .mp4 or .mov</span>
            </button>
          </section>

          <section className="panel">
            <div className="panel-title">
              <Scissors size={18} />
              <h2>Processing</h2>
            </div>
            <label>
              Chunk length (minutes)
              <input
                type="number"
                min={1}
                max={120}
                value={config.videoSubtitles.chunkMinutes}
                onChange={(event) =>
                  void updateConfig({
                    ...config,
                    videoSubtitles: {
                      ...config.videoSubtitles,
                      chunkMinutes: Math.max(1, Math.min(120, Number(event.target.value) || 1)),
                    },
                  })
                }
              />
            </label>
            <label>
              Subtitle line length (chars)
              <input
                type="number"
                min={16}
                max={80}
                value={config.videoSubtitles.maxSubtitleChars}
                onChange={(event) =>
                  void updateConfig({
                    ...config,
                    videoSubtitles: {
                      ...config.videoSubtitles,
                      maxSubtitleChars: Math.max(16, Math.min(80, Number(event.target.value) || 42)),
                    },
                  })
                }
              />
            </label>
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
                  value={config.videoSubtitles.outputDirectory}
                  placeholder="Same folder as the video"
                  onChange={(event) =>
                    void updateConfig({
                      ...config,
                      videoSubtitles: { ...config.videoSubtitles, outputDirectory: event.target.value },
                    })
                  }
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
              disabled={!config.videoSubtitles.outputDirectory.trim() && !videoPath}
            >
              <FolderOpen size={17} />
              <span>Open output folder</span>
            </button>
            <div
              className={`action-tooltip ${generateDisabledReason ? 'has-tooltip' : ''}`}
              data-tooltip={generateDisabledReason}
            >
              <button
                className="primary-button"
                type="button"
                onClick={() => void generate()}
                disabled={!videoPath || busy}
              >
                {busy ? <RefreshCw size={17} /> : <Captions size={17} />}
                <span>{busy ? 'Generating subtitles' : 'Generate subtitle files'}</span>
              </button>
            </div>
          </section>
        </div>

        <aside className="panel video-status-panel">
          <div className="panel-title">
            {result ? <Check size={18} /> : <FileText size={18} />}
            <h2>Output</h2>
          </div>
          <div className="subtitle-progress">
            <div className="progress-bar">
              <span style={{ width: `${progress?.percent ?? (result ? 100 : 0)}%` }} />
            </div>
            <div className="saved-row">
              <Captions size={16} />
              <span>{message}</span>
            </div>
            {progress?.totalChunks ? (
              <div className="model-meta">
                <span>
                  {progress.currentChunk ?? 0} of {progress.totalChunks} chunks
                </span>
                <span>{progress.stage}</span>
              </div>
            ) : null}
          </div>

          {result ? (
            <div className="result-list">
              <div className="path-box">
                <span>SRT</span>
                <code>{result.srtPath}</code>
                <button
                  className="secondary-button compact-button"
                  type="button"
                  onClick={() => void window.voicy.revealGeneratedSubtitle(result.srtPath)}
                >
                  <FolderOpen size={17} />
                  <span>Reveal SRT</span>
                </button>
              </div>
              <div className="path-box">
                <span>Timestamped text</span>
                <code>{result.txtPath}</code>
                <button
                  className="secondary-button compact-button"
                  type="button"
                  onClick={() => void window.voicy.revealGeneratedSubtitle(result.txtPath)}
                >
                  <FolderOpen size={17} />
                  <span>Reveal TXT</span>
                </button>
              </div>
              <div className="model-meta">
                <span>{result.chunks} chunks</span>
                <span>Premiere / After Effects / DaVinci</span>
              </div>
            </div>
          ) : (
            <div className="empty-recordings">
              <FileText size={18} />
              <span>No subtitle files yet.</span>
            </div>
          )}
        </aside>
      </section>
    </main>
  );
}
