import { describe, expect, it } from 'vitest';
import {
  buildMediaDownloadPlan,
  normalizeMediaInfo,
  parseMediaTime,
  preferredMediaFormat,
  validateMediaUrl,
} from './mediaDownload';

const info = normalizeMediaInfo(
  {
    title: 'Fixture',
    formats: [
      { format_id: 'high', ext: 'mp4', height: 2160, vcodec: 'h264', acodec: 'none' },
      { format_id: 'mid', ext: 'mp4', height: 1080, vcodec: 'h264', acodec: 'none' },
      { format_id: 'low', ext: 'mp4', height: 720, vcodec: 'h264', acodec: 'none' },
      { format_id: 'unknown', ext: 'mp4', vcodec: 'h264', acodec: 'none' },
      { format_id: 'audio', ext: 'm4a', abr: 128, vcodec: 'none', acodec: 'aac' },
      { format_id: 'storyboard', ext: 'mhtml', vcodec: 'none', acodec: 'none' },
      { format_id: 'drm', ext: 'mp4', vcodec: 'h264', acodec: 'aac', has_drm: true },
    ],
  },
  'https://example.com/video'
);

describe('media download selection', () => {
  it('downloads a combined format once when it supplies both selections', () => {
    expect(buildMediaDownloadPlan({ url: info.url, videoFormatId: 'combined', audioFormatId: 'combined' })).toEqual({
      selector: 'combined',
      mode: 'video-audio',
    });
  });
  it('keeps exact stream selections and identifies silent video and MP3 modes', () => {
    expect(buildMediaDownloadPlan({ url: info.url, videoFormatId: 'mid', audioFormatId: 'audio' }).selector).toBe(
      'mid+audio'
    );
    expect(buildMediaDownloadPlan({ url: info.url, videoFormatId: 'mid' }).mode).toBe('video-only');
    expect(buildMediaDownloadPlan({ url: info.url, audioFormatId: 'audio' }).mode).toBe('audio-only');
  });
  it('rejects format expressions, empty selections, and invalid clip bounds', () => {
    expect(() => buildMediaDownloadPlan({ url: info.url, videoFormatId: 'best;other' })).toThrow(
      'Invalid media format'
    );
    expect(() => buildMediaDownloadPlan({ url: info.url })).toThrow('Select at least');
    expect(() =>
      buildMediaDownloadPlan({ url: info.url, audioFormatId: 'audio', clip: { startSeconds: 10, endSeconds: 2 } })
    ).toThrow('End time');
  });
  it('filters images and DRM and honors quality ceilings without selecting unknown quality', () => {
    expect(info.videoFormats.map((f) => f.id)).toEqual(['high', 'mid', 'low', 'unknown']);
    expect(preferredMediaFormat(info.videoFormats, 'video', 1440)).toBe('mid');
    expect(preferredMediaFormat(info.videoFormats, 'video', 360)).toBe('low');
    expect(preferredMediaFormat(info.videoFormats, 'video', 0)).toBe('high');
  });
  it('allows extracting MP3 from platforms that only expose combined formats', () => {
    const combined = normalizeMediaInfo(
      { formats: [{ format_id: '1', ext: 'mp4', vcodec: 'h264', acodec: 'aac' }] },
      info.url
    );
    expect(combined.audioFormats[0].id).toBe('1');
    expect(combined.videoFormats[0].id).toBe('1');
  });
  it('validates URLs and timestamp syntax before starting any process', () => {
    expect(validateMediaUrl(' https://example.com/watch?v=1 ')).toBe('https://example.com/watch?v=1');
    for (const url of ['file:///C:/video.mp4', '--exec command', 'https://user:password@example.com'])
      expect(() => validateMediaUrl(url)).toThrow();
    expect(parseMediaTime('01:02:03.5')).toBe(3723.5);
    expect(parseMediaTime('00:65:00')).toBeUndefined();
  });
  it('supports direct MP4 links when yt-dlp cannot infer codecs before downloading', () => {
    const direct = normalizeMediaInfo(
      { title: 'Direct media', format_id: 'mp4', ext: 'mp4', vcodec: null, acodec: null },
      info.url
    );
    expect(direct.videoFormats[0].id).toBe('mp4');
    expect(direct.audioFormats[0].id).toBe('mp4');
  });
});
