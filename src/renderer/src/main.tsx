import React from "react";
import ReactDOM from "react-dom/client";
import { useEffect, useState } from "react";
import { ProgressPage } from "./pages/progress/ProgressPage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { SummariesPage } from "./pages/summaries/SummariesPage";
import { MusicLoopPage } from "./pages/music-loop/MusicLoopPage";
import { RoughCutPage } from "./pages/rough-cut/RoughCutPage";
import { ChatTtsPage } from "./pages/chat-tts/ChatTtsPage";
import { VideoSubtitlesPage } from "./pages/video-subtitles/VideoSubtitlesPage";
import { OverlayWidget } from "./widgets/overlay/OverlayWidget";
import "./app/styles.css";

function getView(): "overlay" | "settings" | "summaries" | "video-subtitles" | "rough-cut" | "music-loop" | "chat-tts" | "progress" {
  const hash = window.location.hash.replace("#", "").replace("/", "");
  const path = window.location.pathname.replace("/", "");
  const route = hash || path || "settings";
  if (route === "overlay") return "overlay";
  if (route === "summaries") return "summaries";
  if (route === "video-subtitles") return "video-subtitles";
  if (route === "rough-cut") return "rough-cut";
  if (route === "music-loop") return "music-loop";
  if (route === "chat-tts") return "chat-tts";
  if (route === "progress") return "progress";
  return "settings";
}

function App(): JSX.Element {
  const [view, setView] = useState(getView);

  useEffect(() => {
    const onRouteChange = (): void => setView(getView());
    window.addEventListener("hashchange", onRouteChange);
    window.addEventListener("popstate", onRouteChange);
    return () => {
      window.removeEventListener("hashchange", onRouteChange);
      window.removeEventListener("popstate", onRouteChange);
    };
  }, []);

  if (view === "overlay") return <OverlayWidget />;
  if (view === "summaries") return <SummariesPage />;
  if (view === "video-subtitles") return <VideoSubtitlesPage />;
  if (view === "rough-cut") return <RoughCutPage />;
  if (view === "music-loop") return <MusicLoopPage />;
  if (view === "chat-tts") return <ChatTtsPage />;
  if (view === "progress") return <ProgressPage />;
  return <SettingsPage />;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
