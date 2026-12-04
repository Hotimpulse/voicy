import { describe, expect, it } from 'vitest';
import { appNavigation, getAppView, getMediaTool, mediaTools } from './navigation';
import { docGuides, docHref, getDocLocation } from '../../pages/docs/guides';

describe('workspace and documentation navigation', () => {
  it('keeps documentation topics and section anchors inside the docs workspace', () => {
    expect(getAppView('#docs/chat-tts/relay')).toBe('docs');
    expect(getAppView('#/docs/settings/models')).toBe('docs');
    expect(getDocLocation('#docs/chat-tts/relay')).toEqual({ topic: 'chat-tts', section: 'relay' });
  });
  it('preserves legacy routes and safely resolves unknown topics and sections', () => {
    expect(getAppView('#progress')).toBe('docs');
    expect(getAppView('#overlay')).toBe('overlay');
    expect(getAppView('')).toBe('settings');
    expect(getAppView('#unknown')).toBe('settings');
    expect(getDocLocation('#docs/subtitles')).toEqual({ topic: 'video-subtitles', section: undefined });
    expect(getDocLocation('#docs/unknown/bad-section')).toEqual({ topic: 'start', section: undefined });
    expect(getDocLocation('#docs/settings/bad-section')).toEqual({ topic: 'settings', section: undefined });
  });
  it('provides a guide and a return link for every tool in the sidebar', () => {
    for (const item of appNavigation.filter((item) => item.group === 'Tools')) {
      const guide = docGuides.find((guide) => guide.id === item.id);
      expect(guide?.view).toBe(item.id);
      expect(getAppView(docHref(item.id))).toBe('docs');
    }
  });
  it('groups media tools while preserving legacy and nested links', () => {
    for (const domain of ['video', 'audio'] as const) {
      for (const tool of mediaTools[domain]) {
        expect(getAppView(`#${tool.id}`)).toBe(domain);
        expect(getAppView(`#/${domain}/${tool.id}`)).toBe(domain);
        expect(getMediaTool(`#${tool.id}`, domain)).toBe(tool.id);
        expect(getMediaTool(`#/${domain}/${tool.id}`, domain)).toBe(tool.id);
        expect(docGuides.some((guide) => guide.id === tool.id && guide.view === tool.id)).toBe(true);
      }
    }
    expect(getMediaTool('#video/unknown', 'video')).toBe('face-swap');
    expect(getMediaTool('#video/chat-tts', 'video')).toBe('face-swap');
    expect(getMediaTool('#audio', 'audio')).toBe('music-loop');
  });
  it('resolves all topic, section, and related tool links', () => {
    for (const guide of docGuides) {
      expect(getDocLocation(docHref(guide.id)).topic).toBe(guide.id);
      for (const section of guide.sections) {
        expect(getDocLocation(docHref(guide.id, section.id))).toEqual({ topic: guide.id, section: section.id });
        for (const link of section.links ?? []) {
          if (link.href.startsWith('#docs/')) {
            const location = getDocLocation(link.href);
            expect(docHref(location.topic, location.section)).toBe(link.href);
          } else {
            const route = link.href.slice(1);
            expect([...appNavigation, ...mediaTools.video, ...mediaTools.audio].some((item) => route === item.id)).toBe(
              true
            );
          }
        }
      }
    }
  });
});
