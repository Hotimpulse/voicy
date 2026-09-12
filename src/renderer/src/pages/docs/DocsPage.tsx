import {
  CheckCircle2,
  ChevronRight,
  Cpu,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Lightbulb,
  LockKeyhole,
  Monitor,
  Settings2,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { AppTopBar } from '../../widgets/app/AppTopBar';
import styles from './DocsPage.module.scss';

interface GuideSection {
  id: string;
  title: string;
  description: string;
  steps: ReactNode[];
  tip?: ReactNode;
}

const quickStart = [
  {
    number: '01',
    title: 'Configure Settings',
    body: 'Choose a microphone, bind a global hotkey, and select Toggle or Push to talk.',
  },
  {
    number: '02',
    title: 'Install local speech',
    body: 'Download the whisper.cpp runtime and a final model. Add a live model for partial words.',
  },
  {
    number: '03',
    title: 'Dictate anywhere',
    body: 'Focus an editable field, use your shortcut, and Voicy pastes the finished transcript.',
  },
  {
    number: '04',
    title: 'Add creator tools',
    body: 'Use the optional local services and files you already have for summaries, media, TTS, and thumbnails.',
  },
];

const guides: GuideSection[] = [
  {
    id: 'settings',
    title: 'Settings & local dictation',
    description: 'Set up the microphone, shortcut, Whisper runtime, models, language, and output behavior.',
    steps: [
      'Choose a microphone, select Toggle hotkey or Push to talk, then click the Global hotkey field and press your shortcut.',
      'Download the whisper.cpp runtime and a final accuracy model such as medium or large-v3-turbo.',
      'For live partial words, enable Live partial transcription, choose a live model such as base, and download it. The final model takes over when you stop speaking.',
      'Leave Auto detect on for multilingual dictation, or choose a language. Use Translate speech to English only when translation is wanted.',
      'Focus an editable field in another app and use the shortcut. Toggle starts and stops recording; Push to talk records while the shortcut is held. The final text is pasted and kept in the clipboard.',
    ],
    tip: 'The managed runtime and models are stored under %APPDATA%\\Voicy. A custom whisper-cli.exe can be selected in Settings when you have a CUDA-enabled build.',
  },
  {
    id: 'summaries',
    title: 'Summaries',
    description: 'Turn local transcript files into searchable, editable notes with LM Studio.',
    steps: [
      'Start LM Studio, load an instruction-capable model, and enable its local server. The default Voicy URL is http://localhost:1234/v1.',
      'Open Summaries, click Refresh models, and select a loaded model. The server URL and model are saved as app settings.',
      'Select a transcript from the library and generate a summary. You can view, edit, save, copy, rename, delete, or reveal files in the recordings folder.',
    ],
    tip: 'Summaries use your local LM Studio server; no OpenAI key is needed. Larger transcripts need a model with enough context and available memory.',
  },
  {
    id: 'subtitles',
    title: 'Video Subs',
    description: 'Create SRT and timestamped TXT sidecars from MP4 or MOV footage.',
    steps: [
      'Make ffmpeg available on PATH, or choose a specific ffmpeg.exe in the Processing panel.',
      'Choose an .mp4 or .mov file. Set the chunk length, subtitle line length, and optional output folder; a blank output folder uses the source folder.',
      'Click Generate subtitle files. Voicy extracts mono 16 kHz audio, transcribes each chunk locally, applies timestamp offsets, and writes SRT plus timestamped TXT output.',
      'Use Reveal SRT or Reveal TXT after generation to open the result in Explorer.',
    ],
    tip: 'Long videos create temporary audio chunks under app data and need extra free disk space. The source video is not changed.',
  },
  {
    id: 'rough-cut',
    title: 'Rough Cut',
    description: 'Review a word-timed transcript, choose strong passages, and render a tighter creator cut.',
    steps: [
      'Choose a video or audio source and let Voicy extract, chunk, and transcribe it with the local Whisper setup.',
      'Review the full transcript, play individual phrases, and click or drag across words to select the passages you want to keep.',
      'Optionally choose a local LM Studio model or enter an OpenAI-compatible endpoint and one-off API key for an automatic take suggestion. The key is not saved to app config.',
      'Review the proposed selection, adjust the handles and timing controls, then confirm the export. The original media remains untouched and Voicy also writes review metadata beside the result.',
    ],
    tip: 'Manual selection works without an AI provider. Local LM Studio keeps the analysis on your machine; a remote provider sends the transcript to the endpoint you choose.',
  },
  {
    id: 'music-loop',
    title: 'Music Loop',
    description: 'Extend a source audio file into an exact-length WAV bed with fades and crossfades.',
    steps: [
      'Choose an audio file and make sure ffmpeg is available or configured in the shared media settings.',
      'Enter the target as Premiere timecode in HH;MM;SS;FF format, then choose the frame rate. The minutes, seconds, and frame fields remain available for precise edits.',
      'Adjust fade in, fade out, and loop blend values. Click Generate exact-length WAV and open the output folder when it is ready.',
    ],
    tip: 'A rhythmically consistent section produces the least noticeable loop. The output is a 48 kHz WAV suitable for editing workflows.',
  },
  {
    id: 'chat-tts',
    title: 'Chat TTS',
    description: 'Read messages from a relay aloud with a local CUDA F5-TTS voice.',
    steps: [
      'Prepare a Python environment with F5-TTS and compatible CUDA/PyTorch dependencies. The current worker starts F5TTS_v1_Base on CUDA; Voicy does not install Python packages for you.',
      'Run your own WebSocket relay or bot. Voicy sends { type: "auth", token } and expects authenticated, then accepts { type: "chat" } or { type: "chat_message" } with a non-empty text field.',
      'In Chat TTS, enter the relay wss:// URL, a dedicated shared relay token, the Python executable, a clean 5–12 second reference recording, and its exact transcript.',
      'Click Save and connect, then Test F5-TTS voice or Export WAV. When the voice works, enable chat read-aloud and route the Windows default output to OBS if needed.',
    ],
    tip: 'Voicy does not include a Twitch bot or any bot credentials. Use the relay format in docs/CHAT_TTS_SETUP.md to connect your own bot or another chat source with a separate relay token.',
  },
  {
    id: 'thumbnail',
    title: 'Thumbnail Studio',
    description: 'Build local layered thumbnails, generate titles, and export a PNG.',
    steps: [
      'Create a project, choose 1280 × 720, 1920 × 1080, or a custom canvas, then upload a background and other assets.',
      'Arrange image, text, arrow, and face layers. Drag to move, use the handles to resize, use the rotation handle, and use the layer list for visibility and stacking order.',
      'Paste or import a .txt script in Script to titles. Generate ten suggestions locally or with the LM Studio model configured for Summaries, then click a title to apply it.',
      'Open Face Studio only if you want six generated upper-body reactions. Add your own OpenAI API key; it is stored locally through the desktop credential store and is not part of the project source.',
      'For Remove BG, install the isolated RMBG environment, accept the model terms, save your own Hugging Face read token, and run removal on the selected image. The downloaded model is reused locally.',
      'Export PNG or copy the finished canvas to the clipboard.',
    ],
    tip: 'RMBG 2.0 is licensed for non-commercial use unless you obtain a BRIA commercial license. Review each provider’s terms before using generated assets commercially.',
  },
  {
    id: 'files',
    title: 'Files, privacy & credentials',
    description: 'Know what stays local, where Voicy writes it, and which integrations are optional.',
    steps: [
      'Whisper models live in %APPDATA%\\Voicy\\models, the managed runtime lives in %APPDATA%\\Voicy\\runtime\\whisper.cpp, and transcript/summary files live in %APPDATA%\\Voicy\\recordings.',
      'General settings are stored in config.json. The Chat TTS relay token is kept separately in an OS-encrypted safeStorage file, and the renderer receives only whether a token is saved.',
      'Thumbnail projects and encrypted Thumbnail credentials are stored locally in thumbnail-session.sqlite. Temporary media and generated chat WAV files are cleaned up after jobs finish.',
      'Network access is limited to model downloads, the LM Studio or OpenAI endpoint you select, the optional Hugging Face model download, and the chat relay you configure.',
    ],
    tip: 'Never commit .env files, API keys, relay tokens, voice recordings, model files, or generated media. The repository ignores local environments, credential files, and external companion projects.',
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    description: 'A short checklist for the most common setup and connection failures.',
    steps: [
      'If dictation is unavailable, verify that the runtime and selected model show as downloaded in Settings. For live text, the live model and streaming runtime must also be present.',
      'If Summaries or AI Rough Cut options are empty, start LM Studio’s local server, load a model, and click Refresh models. For a remote request, check the endpoint and use a fresh key.',
      'If subtitles or Music Loop fail, choose a working ffmpeg.exe or make ffmpeg available on PATH. The error status shows which stage stopped.',
      'If Chat TTS fails, check the wss:// URL, the separate relay token, the authenticated response, the full Python path, and CUDA/F5-TTS installation. The relay must send chat JSON with text.',
      'If OBS cannot hear Chat TTS, capture the Windows default output device with Desktop Audio or use a virtual audio cable to split monitoring from the stream mix.',
    ],
  },
];

export function DocsPage(): JSX.Element {
  const [openGuide, setOpenGuide] = useState('settings');

  return (
    <main className={styles.shell}>
      <AppTopBar activeView="docs" />

      <header className={styles.hero}>
        <div className={styles.heroCopy}>
          <h1>Set up once. Make more locally.</h1>
          <p>
            A practical guide to dictation, media tools, local AI services, Chat TTS relays, and the privacy boundaries
            that matter when you share or extend Voicy.
          </p>
          <div className={styles.heroActions}>
            <a className={styles.primaryLink} href="#settings">
              <Settings2 size={16} /> Open Settings <ChevronRight size={16} />
            </a>
            <span className={styles.heroNote}>
              <LockKeyhole size={15} /> Local-first by default
            </span>
          </div>
        </div>
      </header>

      <section className={styles.quickStart} aria-labelledby="quick-start-title">
        <div className={styles.sectionHeading}>
          <CheckCircle2 size={20} />
          <div>
            <h2 id="quick-start-title">The fast path</h2>
            <p>Get useful local dictation working before adding optional creator workflows.</p>
          </div>
        </div>
        <div className={styles.quickStartGrid}>
          {quickStart.map((item) => (
            <article className={styles.quickStartCard} key={item.number}>
              <span className={styles.quickStartNumber}>{item.number}</span>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className={styles.requirements} aria-labelledby="requirements-title">
        <div className={styles.sectionHeading}>
          <Monitor size={20} />
          <div>
            <h2 id="requirements-title">What you need</h2>
            <p>The core app is local; optional integrations add their own requirements.</p>
          </div>
        </div>
        <div className={styles.requirementGrid}>
          <article>
            <Monitor size={19} />
            <h3>Windows + microphone</h3>
            <p>
              Voicy is currently a Windows desktop app. A working microphone and permission to record are enough to
              start dictating.
            </p>
          </article>
          <article>
            <Cpu size={19} />
            <h3>Memory & compute</h3>
            <p>
              8 GB RAM is a practical minimum; 16 GB or more is more comfortable for larger Whisper models, LM Studio,
              and long media jobs.
            </p>
          </article>
          <article>
            <HardDrive size={19} />
            <h3>Free storage</h3>
            <p>
              Plan for at least 10 GB for models and runtime. Large models, long videos, thumbnail assets, and temporary
              files need more.
            </p>
          </article>
          <article>
            <Wrench size={19} />
            <h3>Optional tools</h3>
            <p>
              LM Studio adds local summaries, ffmpeg adds media workflows, and Python/CUDA adds local F5-TTS and RMBG
              features.
            </p>
          </article>
        </div>
      </section>

      <section className={styles.guide} aria-labelledby="guide-title">
        <div className={styles.sectionHeading}>
          <Lightbulb size={20} />
          <div>
            <h2 id="guide-title">Feature guide</h2>
            <p>Open a section for the exact workflow, setup requirements, and privacy notes.</p>
          </div>
        </div>
        <div className={styles.accordions}>
          {guides.map((guide, index) => {
            const isOpen = openGuide === guide.id;
            const bodyId = `guide-${guide.id}-body`;
            const toggleId = `guide-${guide.id}-toggle`;
            return (
              <article className={`${styles.accordion} ${isOpen ? styles.accordionOpen : ''}`} key={guide.id}>
                <button
                  id={toggleId}
                  className={styles.accordionToggle}
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={bodyId}
                  onClick={() => setOpenGuide(isOpen ? '' : guide.id)}
                >
                  <span className={styles.number}>{String(index + 1).padStart(2, '0')}</span>
                  <span className={styles.accordionTitle}>
                    <strong>{guide.title}</strong>
                    <small>{guide.description}</small>
                  </span>
                  <ChevronRight className={styles.chevron} size={20} />
                </button>
                {isOpen ? (
                  <div id={bodyId} className={styles.accordionBody} role="region" aria-labelledby={toggleId}>
                    <ol>
                      {guide.steps.map((step, stepIndex) => (
                        <li key={stepIndex}>{step}</li>
                      ))}
                    </ol>
                    {guide.tip ? (
                      <aside>
                        <Lightbulb size={16} />
                        <span>{guide.tip}</span>
                      </aside>
                    ) : null}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>

      <footer className={styles.footer}>
        <ShieldCheck size={17} />
        <span>
          Voicy keeps its core speech and media workflows on your machine; you choose every optional connection.
        </span>
        <a href="#settings">
          Back to Settings <ExternalLink size={14} />
        </a>
      </footer>
    </main>
  );
}
