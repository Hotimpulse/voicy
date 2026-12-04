import type { MediaDownloadFormat, MediaDownloadInfo, MediaDownloadMode, MediaDownloadRequest } from './types';

export function validateMediaUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 8192) throw new Error('Enter a valid video URL');
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error();
    return url.toString();
  } catch {
    throw new Error('Enter a public HTTP or HTTPS video URL');
  }
}

export function buildMediaDownloadPlan(request: MediaDownloadRequest): { selector: string; mode: MediaDownloadMode } {
  const { videoFormatId: video, audioFormatId: audio, clip } = request;
  for (const id of [video, audio]) {
    if (id !== undefined && (typeof id !== 'string' || !/^[\w.-]{1,100}$/.test(id)))
      throw new Error('Invalid media format');
  }
  if (
    clip &&
    (!Number.isFinite(clip.startSeconds) ||
      !Number.isFinite(clip.endSeconds) ||
      clip.startSeconds < 0 ||
      clip.endSeconds <= clip.startSeconds)
  )
    throw new Error('End time must be after start time');
  if (video && audio) return { selector: video === audio ? video : `${video}+${audio}`, mode: 'video-audio' };
  if (video) return { selector: video, mode: 'video-only' };
  if (audio) return { selector: audio, mode: 'audio-only' };
  throw new Error('Select at least one video or audio format');
}

export function normalizeMediaInfo(raw: Record<string, unknown>, url: string): MediaDownloadInfo {
  const formats: MediaDownloadFormat[] = [];
  for (const item of Array.isArray(raw.formats) ? raw.formats : [raw]) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    if (f.has_drm || !/^[\w.-]{1,100}$/.test(String(f.format_id))) continue;
    const videoExtension = /^(mp4|webm|mkv|mov|m4v|avi|flv|ts|mpeg|mpg)$/i.test(String(f.ext));
    const audioExtension = /^(m4a|mp3|aac|wav|flac|ogg|opus|wma|aiff)$/i.test(String(f.ext));
    // Generic/direct media extractors may omit codecs until the file is downloaded.
    const hasVideo = f.vcodec !== 'none' && (!!f.vcodec || videoExtension || positive(f.height) > 0);
    const hasAudio = f.acodec !== 'none' && (!!f.acodec || audioExtension || videoExtension);
    if (!hasVideo && !hasAudio) continue;
    formats.push({
      id: String(f.format_id),
      extension: String(f.ext ?? ''),
      height: positive(f.height),
      fps: positive(f.fps),
      bitrate: positive(f.abr) || (hasAudio && !hasVideo ? positive(f.tbr) : 0),
      sizeBytes: positive(f.filesize) || positive(f.filesize_approx) || undefined,
      hasVideo,
      hasAudio,
      codec: String(hasVideo ? f.vcodec : f.acodec),
      language: typeof f.language === 'string' ? f.language : undefined,
    });
  }
  const videoFormats = formats.filter((f) => f.hasVideo).sort((a, b) => b.height - a.height || b.fps - a.fps);
  const separateAudio = formats.filter((f) => f.hasAudio && !f.hasVideo);
  const audioFormats = (separateAudio.length ? separateAudio : formats.filter((f) => f.hasAudio)).sort(
    (a, b) => b.bitrate - a.bitrate
  );
  if (!videoFormats.length && !audioFormats.length) throw new Error('No downloadable video or audio formats found');
  const thumbnail = typeof raw.thumbnail === 'string' && /^https?:\/\//.test(raw.thumbnail) ? raw.thumbnail : undefined;
  return {
    url,
    title: String(raw.title ?? 'Untitled video'),
    uploader: String(raw.uploader ?? raw.channel ?? ''),
    durationSeconds: positive(raw.duration),
    thumbnail,
    videoFormats,
    audioFormats,
  };
}

export function preferredMediaFormat(
  formats: MediaDownloadFormat[],
  kind: 'video' | 'audio',
  target: number
): string | undefined {
  if (!formats.length) return undefined;
  const score = (f: MediaDownloadFormat): number => (kind === 'video' ? f.height : f.bitrate);
  const ranked = [...formats].sort((a, b) => score(b) - score(a) || b.fps - a.fps);
  if (target <= 0) return ranked[0].id;
  const known = ranked.filter((f) => score(f) > 0);
  return (known.find((f) => score(f) <= target) ?? known.at(-1) ?? ranked[0]).id;
}

export function formatMediaTime(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds));
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}

export function parseMediaTime(value: string): number | undefined {
  if (!/^\d+(?::[0-5]\d){0,2}(?:\.\d{1,3})?$/.test(value.trim())) return undefined;
  return value
    .trim()
    .split(':')
    .reduce((total, part) => total * 60 + Number(part), 0);
}

function positive(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
