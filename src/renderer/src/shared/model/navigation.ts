import {
  AudioWaveform,
  BookOpen,
  Captions,
  Download,
  FileText,
  Image,
  MessageSquare,
  Mic,
  Music,
  Scissors,
  Film,
  ScanFace,
  PersonStanding,
  Boxes,
} from 'lucide-react';

export const appNavigation = [
  { id: 'settings', title: 'Dictation', icon: Mic, group: 'Tools' },
  { id: 'summaries', title: 'Summaries', icon: FileText, group: 'Tools' },
  { id: 'video', title: 'Video', icon: Film, group: 'Tools' },
  { id: 'audio', title: 'Audio', icon: AudioWaveform, group: 'Tools' },
  { id: 'thumbnail', title: 'Thumbnail', icon: Image, group: 'Tools' },
  { id: 'downloader', title: 'Downloader', icon: Download, group: 'Tools' },
  { id: 'models', title: 'Models', icon: Boxes, group: 'Resources' },
  { id: 'docs', title: 'Documentation', icon: BookOpen, group: 'Resources' },
] as const;
export type AppView = (typeof appNavigation)[number]['id'];

export const mediaTools = {
  video: [
    { id: 'face-swap', title: 'Face swap', icon: ScanFace, description: 'Swap a portrait into a video on your GPU.' },
    {
      id: 'character-replacement',
      title: 'Character replacement',
      icon: PersonStanding,
      description: 'Replace the main person with a character from a picture.',
    },
    { id: 'rough-cut', title: 'Rough cut', icon: Scissors, description: 'Select takes from a word-timed transcript.' },
    {
      id: 'video-subtitles',
      title: 'Subtitles',
      icon: Captions,
      description: 'Create subtitle and transcript sidecars.',
    },
  ],
  audio: [
    { id: 'music-loop', title: 'Music loop', icon: Music, description: 'Make an exact-length music bed with fades.' },
    {
      id: 'sound-effects',
      title: 'Sound effects',
      icon: AudioWaveform,
      description: 'Generate sounds locally from a prompt.',
    },
    { id: 'chat-tts', title: 'Chat TTS', icon: MessageSquare, description: 'Read chat aloud with your local voices.' },
  ],
} as const;
export type MediaDomain = keyof typeof mediaTools;
export type MediaTool = (typeof mediaTools)[MediaDomain][number]['id'];
export type AppRoute = AppView | MediaTool;

export function getMediaTool(hash: string, domain: MediaDomain): MediaTool {
  const [route, tool] = hash.replace(/^#\/?/, '').split('/');
  const tools = mediaTools[domain];
  return tools.find((item) => item.id === (route === domain ? tool : route))?.id ?? tools[0].id;
}

export function getAppView(hash: string, pathname = ''): AppView | 'overlay' {
  const route = (hash.replace(/^#\/?/, '') || pathname.replace(/^\//, '')).split('/')[0];
  if (route === 'overlay') return 'overlay';
  if (route === 'progress') return 'docs';
  for (const domain of ['video', 'audio'] as const) {
    if (mediaTools[domain].some((tool) => tool.id === route)) return domain;
  }
  return appNavigation.find((item) => item.id === route)?.id ?? 'settings';
}
