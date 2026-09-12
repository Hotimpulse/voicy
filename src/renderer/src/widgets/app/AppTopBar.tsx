import { BookOpen, Check, Download, Menu, Radio, RefreshCw, TriangleAlert, X } from 'lucide-react';
import type { DictationState } from '../../../../shared/types';
import type { UpdateStatus } from '../../../../shared/types';
import { useEffect, useState } from 'react';
import { useJobs } from '../../shared/model/useJobs';

interface AppTopBarProps {
  activeView:
    'settings' | 'summaries' | 'video-subtitles' | 'rough-cut' | 'music-loop' | 'chat-tts' | 'thumbnail' | 'docs';
  state?: DictationState;
}

export function AppTopBar({ activeView, state }: AppTopBarProps): JSX.Element {
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>();
  const jobs = useJobs();

  useEffect(() => {
    let mounted = true;
    const unsubscribe = window.voicy.onUpdateStatus((next) => setUpdateStatus(next));
    void window.voicy.getUpdateStatus().then((next) => {
      if (mounted) setUpdateStatus(next);
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const updateLabel = getUpdateLabel(updateStatus);
  const updateBusy = updateStatus?.state === 'checking' || updateStatus?.state === 'updating';
  const activeJob = jobs.find((job) => job.state === 'queued' || job.state === 'running');
  const handleUpdate = async (): Promise<void> => {
    if (updateBusy) return;
    if (updateStatus?.state === 'available') await window.voicy.startUpdate();
    else await window.voicy.checkForUpdate();
  };

  return (
    <div className="app-topbar">
      <div className="app-topbar-left">
        <button
          className="app-menu-button"
          type="button"
          onClick={() => void window.voicy.showAppMenu()}
          title="Open menu"
        >
          <Menu size={18} />
        </button>
        <span className="app-wordmark">Voicy</span>
      </div>

      <nav className="app-topbar-nav" aria-label="Voicy sections">
        <a className={activeView === 'settings' ? 'active' : ''} href="#settings">
          Settings
        </a>
        <a className={activeView === 'summaries' ? 'active' : ''} href="#summaries">
          Summaries
        </a>
        <a className={activeView === 'video-subtitles' ? 'active' : ''} href="#video-subtitles">
          Video Subs
        </a>
        <a className={activeView === 'rough-cut' ? 'active' : ''} href="#rough-cut">
          Rough Cut
        </a>
        <a className={activeView === 'music-loop' ? 'active' : ''} href="#music-loop">
          Music Loop
        </a>
        <a className={activeView === 'chat-tts' ? 'active' : ''} href="#chat-tts">
          Chat TTS
        </a>
        <a className={activeView === 'thumbnail' ? 'active' : ''} href="#thumbnail">
          Thumbnail
        </a>
        <a className={activeView === 'docs' ? 'active' : ''} href="#docs">
          <BookOpen size={15} /> Docs
        </a>
      </nav>

      <div className="topbar-actions">
        {state ? (
          <div className={`topbar-status ${state.status}`}>
            <Radio size={15} />
            <span>{state.message ?? state.status}</span>
          </div>
        ) : (
          <div className="topbar-status idle">
            <Check size={15} />
            <span>Ready</span>
          </div>
        )}
        {activeJob ? (
          <div className="topbar-job" title={activeJob.status}>
            <span>{activeJob.status}</span>
            <button
              type="button"
              aria-label={`Cancel ${activeJob.operation}`}
              onClick={() => void window.voicy.cancelJob(activeJob.id)}
            >
              <X size={14} />
            </button>
          </div>
        ) : null}
        <button
          className={`update-status-button ${updateStatus?.state ?? 'checking'}`}
          type="button"
          aria-label={updateLabel}
          title={updateLabel}
          disabled={updateBusy}
          onClick={() => void handleUpdate()}
        >
          {updateStatus?.state === 'available' ? (
            <Download size={16} />
          ) : updateStatus?.state === 'error' ? (
            <TriangleAlert size={16} />
          ) : updateBusy ? (
            <RefreshCw className="update-spinner" size={16} />
          ) : (
            <Check size={16} />
          )}
        </button>
      </div>
    </div>
  );
}

function getUpdateLabel(status: UpdateStatus | undefined): string {
  if (!status || status.state === 'checking') return 'Checking for Voicy updates';
  if (status.state === 'updating') return 'Updating Voicy';
  if (status.state === 'available')
    return `Update Voicy to ${status.latestCommit?.slice(0, 7) ?? 'the latest version'}`;
  if (status.state === 'error') return `${status.message} · Click to retry`;
  return 'Voicy is up to date · Click to check again';
}
