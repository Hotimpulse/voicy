import { useEffect, useRef, useState } from 'react';
import { getMediaTool, mediaTools, type MediaDomain } from '../../shared/model/navigation';
import { FaceSwapPage } from '../face-swap/FaceSwapPage';
import { CharacterReplacementPage } from '../character-replacement/CharacterReplacementPage';
import { VideoSubtitlesPage } from '../video-subtitles/VideoSubtitlesPage';
import { RoughCutPage } from '../rough-cut/RoughCutPage';
import { MusicLoopPage } from '../music-loop/MusicLoopPage';
import { SoundEffectsPage } from '../sound-effects/SoundEffectsPage';
import { ChatTtsPage } from '../chat-tts/ChatTtsPage';
import styles from './MediaWorkspace.module.scss';

const pages = {
  'face-swap': FaceSwapPage,
  'character-replacement': CharacterReplacementPage,
  'video-subtitles': VideoSubtitlesPage,
  'rough-cut': RoughCutPage,
  'music-loop': MusicLoopPage,
  'sound-effects': SoundEffectsPage,
  'chat-tts': ChatTtsPage,
};

export function MediaWorkspace({ domain, visible = true }: { domain: MediaDomain; visible?: boolean }) {
  const content = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(() => getMediaTool(window.location.hash, domain));
  const [visited, setVisited] = useState(() => new Set([active]));
  useEffect(() => {
    const change = () => {
      // Keep this workspace's tab when another workspace receives a route change.
      const route = window.location.hash.replace(/^#\/?/, '').split('/')[0];
      if (route !== domain && !mediaTools[domain].some((tool) => tool.id === route)) return;
      if (route === domain && !window.location.hash.replace(/^#\/?/, '').split('/')[1]) return;
      const next = getMediaTool(window.location.hash, domain);
      setActive(next);
      setVisited((current) => new Set([...current, next]));
    };
    window.addEventListener('hashchange', change);
    window.addEventListener('popstate', change);
    return () => {
      window.removeEventListener('hashchange', change);
      window.removeEventListener('popstate', change);
    };
  }, [domain]);
  useEffect(() => {
    content.current
      ?.querySelectorAll<HTMLMediaElement>(visible ? 'section[hidden] video, section[hidden] audio' : 'video, audio')
      .forEach((player) => player.pause());
  }, [active, visible]);
  const current = mediaTools[domain].find((item) => item.id === active)!;
  return (
    <main className={styles.workspace}>
      <header className={styles.header}>
        <div>
          <h1>{domain === 'video' ? 'Video' : 'Audio'}</h1>
          <p>{current.description}</p>
        </div>
        <a href={`#docs/${active}`} className={styles.guide}>
          Tool guide
        </a>
      </header>
      <nav className={styles.tabs} aria-label={`${domain === 'video' ? 'Video' : 'Audio'} tools`}>
        {mediaTools[domain].map((tool) => (
          <a key={tool.id} href={`#${domain}/${tool.id}`} aria-current={active === tool.id ? 'page' : undefined}>
            <tool.icon size={17} />
            {tool.title}
          </a>
        ))}
      </nav>
      <div className={styles.content} ref={content}>
        {mediaTools[domain].map((tool) => {
          const Page = pages[tool.id];
          return (
            <section key={tool.id} hidden={tool.id !== active} aria-label={tool.title}>
              {visited.has(tool.id) ? <Page /> : null}
            </section>
          );
        })}
      </div>
    </main>
  );
}
