import { CheckCircle2, CircleDashed, FileText, PackageCheck } from "lucide-react";
import { AppTopBar } from "../../widgets/app/AppTopBar";
import { useJobs } from "../../shared/model/useJobs";

interface ProgressGroup {
  title: string;
  items: string[];
}

const completed: ProgressGroup[] = [
  {
    title: "Core dictation",
    items: [
	      "Always-on-top draggable overlay with mute, level meter, and tray controls",
	      "Toggle dictation and push-to-talk activation modes",
	      "Safer default global hotkey with automatic fallback when Windows rejects the legacy shortcut",
	      "Shortcut capture in Settings for rewiring the global dictation hotkey",
	      "Microphone selection, optional desktop loopback capture, and persisted audio settings",
	      "Clipboard paste insertion into the active Windows app after transcription"
    ]
  },
  {
    title: "Local speech stack",
    items: [
      "whisper.cpp model picker, downloader, and SHA-1 verification",
      "Managed whisper.cpp runtime installer plus custom whisper-cli.exe selection",
      "Local transcription and English translation output modes",
      "Long-pause silence compaction before dictation transcription",
      "Transcript cleanup for Whisper non-speech placeholders"
    ]
  },
	  {
	    title: "Transcript workflow",
	    items: [
	      "Automatic .txt transcript saving with date-time names",
	      "Voice Recordings list with copy-to-clipboard actions and folder reveal",
	      "Summaries tab with LM Studio model discovery through the local OpenAI-compatible server",
	      "Summary files saved beside transcripts with an in-app viewer",
	      "Transcript and summary search, edit, rename, delete, copy, and folder-open tools"
	    ]
	  },
  {
    title: "Creator tools",
    items: [
      "Video Subs tab for .mp4/.mov chunking through ffmpeg and local SRT/TXT sidecar generation",
      "Rough Cut tab for pause-aware transcript analysis and approved render export",
      "Music Loop tab for exact-length WAV bed generation with fades and crossfades"
    ]
  },
  {
    title: "Desktop app shell",
    items: [
      "Electron, React, TypeScript, electron-vite, and electron-builder scaffold",
      "Full-screen settings window with responsive compact mode",
      "Top navigation across Settings, Summaries, Video Subs, Rough Cut, Music Loop, Chat TTS, and Progress",
      "Config persistence in the Electron app data folder",
      "Packaged unsigned NSIS installer for Windows"
    ]
  }
];

const inProgress: ProgressGroup[] = [
  {
    title: "Reliability hardening",
    items: [
      "Runtime testing with real microphone devices, long pauses, and desktop audio",
      "End-to-end validation against LM Studio with locally installed models",
      "More graceful empty-cursor behavior beyond clipboard fallback"
    ]
  },
  {
    title: "Product polish",
	    items: [
	      "Signed production app icon and signed installer",
	      "Automated UI smoke tests for the major tabs"
	    ]
  }
];

export function ProgressPage(): JSX.Element {
  const jobs = useJobs();
  return (
    <main className="settings-shell">
      <AppTopBar activeView="progress" />

      <header className="settings-header">
        <div>
          <div className="eyebrow">Progress</div>
          <h1>Voicy build progress.</h1>
        </div>
      </header>

      <section className="settings-grid">
        <section className="panel">
          <div className="panel-title">
            <CircleDashed size={18} />
            <h2>Background jobs</h2>
          </div>
          {jobs.length ? (
            <ul className="progress-list">
              {jobs.slice(0, 20).map((job) => (
                <li key={job.id}>
                  {job.state === "completed" ? <CheckCircle2 size={17} /> : <CircleDashed size={17} />}
                  <span>{job.feature}: {job.status}{job.progress !== undefined ? ` (${job.progress}%)` : ""}</span>
                  {(job.state === "queued" || job.state === "running") && (
                    <button type="button" onClick={() => void window.voicy.cancelJob(job.id)}>Cancel</button>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="muted">No background jobs have run in this session.</p>}
        </section>

        <section className="panel">
          <div className="panel-title">
            <PackageCheck size={18} />
            <h2>Completed</h2>
          </div>
          <ul className="progress-group-list">
            {completed.map((group) => (
              <li className="progress-group" key={group.title}>
                <h3>{group.title}</h3>
                <ul className="progress-list">
                  {group.items.map((item) => (
                    <li key={item}>
                      <CheckCircle2 size={17} />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </section>

        <section className="panel">
          <div className="panel-title">
            <CircleDashed size={18} />
            <h2>Remaining Product Hardening</h2>
          </div>
          <ul className="progress-group-list">
            {inProgress.map((group) => (
              <li className="progress-group" key={group.title}>
                <h3>{group.title}</h3>
                <ul className="progress-list muted-list">
                  {group.items.map((item) => (
                    <li key={item}>
                      <CircleDashed size={17} />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <div className="doc-callout">
            <FileText size={17} />
            <span>Detailed dated change log is in the workspace docs folder.</span>
          </div>
        </section>
      </section>
    </main>
  );
}
