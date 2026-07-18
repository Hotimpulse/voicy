import { Check, Menu, Radio } from "lucide-react";
import type { DictationState } from "../../../../shared/types";

interface AppTopBarProps {
  activeView: "settings" | "summaries" | "video-subtitles" | "rough-cut" | "music-loop" | "chat-tts" | "progress";
  state?: DictationState;
}

export function AppTopBar({ activeView, state }: AppTopBarProps): JSX.Element {
  return (
    <div className="app-topbar">
      <div className="app-topbar-left">
        <button className="app-menu-button" type="button" onClick={() => void window.voicy.showAppMenu()} title="Open menu">
          <Menu size={18} />
        </button>
        <span className="app-wordmark">Voicy</span>
      </div>

      <nav className="app-topbar-nav" aria-label="Voicy sections">
        <a className={activeView === "settings" ? "active" : ""} href="#settings">
          Settings
        </a>
        <a className={activeView === "summaries" ? "active" : ""} href="#summaries">
          Summaries
        </a>
        <a className={activeView === "video-subtitles" ? "active" : ""} href="#video-subtitles">
          Video Subs
        </a>
        <a className={activeView === "rough-cut" ? "active" : ""} href="#rough-cut">
          Rough Cut
        </a>
        <a className={activeView === "music-loop" ? "active" : ""} href="#music-loop">
          Music Loop
        </a>
        <a className={activeView === "chat-tts" ? "active" : ""} href="#chat-tts">
          Chat TTS
        </a>
        <a className={activeView === "progress" ? "active" : ""} href="#progress">
          Progress
        </a>
      </nav>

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
    </div>
  );
}
