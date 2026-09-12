import React from 'react';
import ReactDOM from 'react-dom/client';
import { useEffect, useState } from 'react';
import { DocsPage } from './pages/docs/DocsPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { SummariesPage } from './pages/summaries/SummariesPage';
import { MusicLoopPage } from './pages/music-loop/MusicLoopPage';
import { RoughCutPage } from './pages/rough-cut/RoughCutPage';
import { ChatTtsPage } from './pages/chat-tts/ChatTtsPage';
import { VideoSubtitlesPage } from './pages/video-subtitles/VideoSubtitlesPage';
import { ThumbnailPage } from './pages/thumbnail/ThumbnailPage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OverlayWidget } from './widgets/overlay/OverlayWidget';
import './app/button-tokens.scss';
import './app/styles.css';

const queryClient = new QueryClient();

function getView():
  | 'overlay'
  | 'settings'
  | 'summaries'
  | 'video-subtitles'
  | 'rough-cut'
  | 'music-loop'
  | 'chat-tts'
  | 'thumbnail'
  | 'docs' {
  const hash = window.location.hash.replace('#', '').replace('/', '');
  const path = window.location.pathname.replace('/', '');
  const route = hash || path || 'settings';
  if (route === 'overlay') return 'overlay';
  if (route === 'summaries') return 'summaries';
  if (route === 'video-subtitles') return 'video-subtitles';
  if (route === 'rough-cut') return 'rough-cut';
  if (route === 'music-loop') return 'music-loop';
  if (route === 'chat-tts') return 'chat-tts';
  if (route === 'thumbnail') return 'thumbnail';
  if (route === 'docs' || route === 'progress') return 'docs';
  return 'settings';
}

function App(): JSX.Element {
  const [view, setView] = useState(getView);

  useEffect(() => {
    const onRouteChange = (): void => setView(getView());
    const onNavigate = (route: string): void => {
      window.location.hash = route;
    };
    window.addEventListener('hashchange', onRouteChange);
    window.addEventListener('popstate', onRouteChange);
    const unsubscribe = window.voicy.onAppNavigate(onNavigate);
    return () => {
      window.removeEventListener('hashchange', onRouteChange);
      window.removeEventListener('popstate', onRouteChange);
      unsubscribe();
    };
  }, []);

  if (view === 'overlay') return <OverlayWidget />;

  // Keep every workspace mounted after it has loaded. A tab change now only hides
  // the view, so an in-flight IPC request retains its progress and result state.
  return (
    <>
      <div hidden={view !== 'settings'}>
        <SettingsPage />
      </div>
      <div hidden={view !== 'summaries'}>
        <SummariesPage />
      </div>
      <div hidden={view !== 'video-subtitles'}>
        <VideoSubtitlesPage />
      </div>
      <div hidden={view !== 'rough-cut'}>
        <RoughCutPage />
      </div>
      <div hidden={view !== 'music-loop'}>
        <MusicLoopPage />
      </div>
      <div hidden={view !== 'chat-tts'}>
        <ChatTtsPage />
      </div>
      <div hidden={view !== 'thumbnail'}>
        <ThumbnailPage />
      </div>
      <div hidden={view !== 'docs'}>
        <DocsPage />
      </div>
    </>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
);
