import type { JSX } from 'react';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { useEffect, useState } from 'react';
import { DocsPage } from './pages/docs/DocsPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { SummariesPage } from './pages/summaries/SummariesPage';
import { MediaWorkspace } from './pages/media/MediaWorkspace';
import { ThumbnailPage } from './pages/thumbnail/ThumbnailPage';
import { DownloaderPage } from './pages/downloader/DownloaderPage';
import { ModelsPage } from './pages/models/ModelsPage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OverlayWidget } from './widgets/overlay/OverlayWidget';
import './app/button-tokens.scss';
import './app/styles.css';
import './app/layout.css';
import { AppSidebar } from './widgets/app/AppSidebar';
import { AppTopBar } from './widgets/app/AppTopBar';
import { SidebarProvider } from './shared/ui/sidebar';
import { getAppView } from './shared/model/navigation';
import type { DictationState } from '../../shared/types';

const queryClient = new QueryClient();

function getView() {
  return getAppView(window.location.hash, window.location.pathname);
}

function App(): JSX.Element {
  const [view, setView] = useState(getView);
  const [state, setState] = useState<DictationState>({ status: 'idle' });
  useEffect(() => {
    let mounted = true;
    const unsubscribe = window.voicy.onDictationState((next) => {
      if (mounted) setState(next);
    });
    void window.voicy.getDictationState().then((next) => {
      if (mounted) setState(next);
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);
  const [visited, setVisited] = useState(() => new Set([getView()]));

  useEffect(() => {
    setVisited((current) => (current.has(view) ? current : new Set([...current, view])));
  }, [view]);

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
    <SidebarProvider>
      <AppSidebar activeView={view} />
      <div className="app-workspace">
        <AppTopBar activeView={view} state={state} />
        <div className="app-views">
          <div className="app-view" hidden={view !== 'settings'}>
            {view === 'settings' || visited.has('settings') ? <SettingsPage /> : null}
          </div>
          <div className="app-view" hidden={view !== 'summaries'}>
            {view === 'summaries' || visited.has('summaries') ? <SummariesPage /> : null}
          </div>
          <div className="app-view" hidden={view !== 'video'}>
            {view === 'video' || visited.has('video') ? (
              <MediaWorkspace domain="video" visible={view === 'video'} />
            ) : null}
          </div>
          <div className="app-view" hidden={view !== 'audio'}>
            {view === 'audio' || visited.has('audio') ? (
              <MediaWorkspace domain="audio" visible={view === 'audio'} />
            ) : null}
          </div>
          <div className="app-view" hidden={view !== 'thumbnail'}>
            {view === 'thumbnail' || visited.has('thumbnail') ? <ThumbnailPage /> : null}
          </div>
          <div className="app-view" hidden={view !== 'downloader'}>
            {view === 'downloader' || visited.has('downloader') ? (
              <DownloaderPage active={view === 'downloader'} />
            ) : null}
          </div>
          <div className="app-view" hidden={view !== 'docs'}>
            {view === 'docs' || visited.has('docs') ? <DocsPage /> : null}
          </div>
          <div className="app-view" hidden={view !== 'models'}>
            {view === 'models' || visited.has('models') ? <ModelsPage /> : null}
          </div>
        </div>
      </div>
    </SidebarProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>
);
