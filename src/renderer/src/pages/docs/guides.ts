import type { AppRoute } from '../../shared/model/navigation';

interface DocSection {
  id: string;
  title: string;
  paragraphs: string[];
  links?: { title: string; href: string }[];
  code?: string;
}
interface DocGuide {
  id: string;
  title: string;
  group: 'Getting started' | 'Tools' | 'Reference';
  description: string;
  view?: AppRoute;
  toolLabel?: string;
  sections: DocSection[];
  note?: string;
}

export const docGuides: DocGuide[] = [
  {
    id: 'character-replacement',
    title: 'Character replacement',
    group: 'Tools',
    description: 'Replace the main person in a video with a character from a picture, locally.',
    view: 'character-replacement',
    toolLabel: 'character replacement',
    sections: [
      {
        id: 'setup',
        title: 'Local H3 setup',
        paragraphs: [
          'Character replacement uses a pinned Openjutsu workflow with MiniMax H3, SAM 3.1 tracking and Qwen3-VL descriptions in your local ComfyUI engine. Install / repair dependencies verifies weights and installs the required node packs. Models default to G:\\COMFY_MODELS\\models\\ComfyUI.',
          'Choose your existing ComfyUI installation under Models and folders. Start ComfyUI after installation; if it was already running, restart it to load the new nodes. The same engine and queue serve Thumbnail generation. Voicy never sends these inputs to a hosted generation API.',
        ],
      },
      {
        id: 'generate',
        title: 'Replace a character',
        paragraphs: [
          'Choose a clear character picture showing the intended outfit, then a driving video with one main person. New videos default to their full length; Use full video restores that selection after trimming. The workflow replaces the main tracked person, so begin with an uncluttered clip. If a render stops, Resume render keeps completed clips and reconnects to its existing job or continues the remaining clips using the saved settings.',
          'Preview renders three seconds at 480p. Generate video processes the selected section at the chosen resolution. Start at 480p; longer clips and higher resolutions need more time and memory. The final MP4 preserves the original section’s audio, and a JSON sidecar records the settings and source revisions.',
          'Generation options include hats in the replacement area or let H3 hear the source audio. By default the generator hears silence to reduce invented singing, while final assembly restores the original soundtrack.',
        ],
      },
      {
        id: 'jobs',
        title: 'Jobs and recovery',
        paragraphs: [
          'Switching Video tabs preserves the draft and job. Cancel targets only this job in the shared queue. If submission or output confirmation fails, check ComfyUI before retrying; completed outputs and generation checkpoints can remain on the model drive.',
          'The workflow follows the selected person’s performance but can change details, hands, occlusions or identity. Preview the actual inputs before a longer render.',
        ],
        links: [{ title: 'Open character replacement', href: '#character-replacement' }],
      },
    ],
  },
  {
    id: 'start',
    title: 'Quick start',
    group: 'Getting started',
    description: 'Configure a microphone, install Whisper, and dictate into any editable field.',
    view: 'settings',
    toolLabel: 'dictation settings',
    sections: [
      {
        id: 'requirements',
        title: 'Requirements',
        paragraphs: [
          'Windows, a working microphone, and space for the selected Whisper model. Larger speech and language models require more memory.',
        ],
      },
      {
        id: 'setup',
        title: 'Set up dictation',
        paragraphs: [
          'Choose your microphone and global hotkey in Dictation. Download the whisper.cpp runtime and a final transcription model.',
        ],
        links: [
          { title: 'Dictation setup', href: '#docs/settings' },
          { title: 'Open Dictation', href: '#settings' },
        ],
      },
      {
        id: 'record',
        title: 'Record',
        paragraphs: [
          'Focus an editable field. Press your shortcut to start and stop recording, or hold it if you selected Push to talk. Voicy pastes the final text and keeps it in the clipboard.',
        ],
      },
      {
        id: 'tools',
        title: 'Optional tools',
        paragraphs: [
          'LM Studio provides local summaries. FFmpeg supports subtitles, cuts, loops, and downloads. Chat TTS needs a Python environment and your own chat relay.',
        ],
        links: [
          { title: 'Summaries', href: '#docs/summaries' },
          { title: 'Chat TTS', href: '#docs/chat-tts' },
          { title: 'Downloader', href: '#docs/downloader' },
        ],
      },
    ],
  },
  {
    id: 'settings',
    title: 'Dictation',
    group: 'Tools',
    description: 'Capture speech with local Whisper models and a global shortcut.',
    view: 'settings',
    toolLabel: 'dictation settings',
    sections: [
      {
        id: 'microphone',
        title: 'Microphone',
        paragraphs: [
          'Choose an input device and allow microphone access in Windows. Refresh devices after connecting a new microphone.',
        ],
      },
      {
        id: 'hotkey',
        title: 'Global hotkey',
        paragraphs: [
          'Click the Global hotkey field and press your shortcut. Toggle starts and stops recording; Push to talk records while the shortcut is held. Focus the destination field before recording.',
        ],
      },
      {
        id: 'models',
        title: 'Whisper models',
        paragraphs: [
          'Download the whisper.cpp runtime and a transcription model, such as medium or large-v3-turbo. Recording continues until you stop. Voicy then transcribes the complete recording, copies the result once, and pastes once if an editable field is focused.',
        ],
      },
      {
        id: 'language',
        title: 'Language & output',
        paragraphs: [
          'Use Auto detect for multilingual dictation, or select a language. Choose Translate speech to English only when you want translated output.',
        ],
      },
    ],
    note: 'Models and the managed runtime are stored under %APPDATA%\\Voicy. Select a custom whisper-cli.exe if you use a CUDA-enabled build.',
  },
  {
    id: 'summaries',
    title: 'Summaries',
    group: 'Tools',
    description: 'Create and edit notes from saved transcripts using LM Studio.',
    view: 'summaries',
    sections: [
      {
        id: 'server',
        title: 'Local server',
        paragraphs: [
          'Load an instruction model in LM Studio and start its local server. The default endpoint is http://localhost:1234/v1.',
        ],
      },
      {
        id: 'model',
        title: 'Select a model',
        paragraphs: ['Click Refresh models and choose a loaded model. Voicy saves the server URL and model selection.'],
      },
      {
        id: 'summary',
        title: 'Generate & edit',
        paragraphs: [
          'Select a transcript and generate a summary. Edit and save the result, copy its text, or reveal the source file in Explorer.',
        ],
      },
    ],
    note: 'No OpenAI key is needed for LM Studio. The model must have enough context for your transcript.',
  },
  {
    id: 'video-subtitles',
    title: 'Video subtitles',
    group: 'Tools',
    description: 'Generate SRT and timestamped TXT files from MP4 or MOV footage.',
    view: 'video-subtitles',
    sections: [
      {
        id: 'ffmpeg',
        title: 'FFmpeg',
        paragraphs: [
          'Install FFmpeg on PATH, or select ffmpeg.exe in the Processing panel. Its path is shared with the other media tools.',
        ],
      },
      {
        id: 'source',
        title: 'Source & output',
        paragraphs: [
          'Choose a video, chunk length, and subtitle line length. Leave the output folder blank to save beside the source.',
        ],
      },
      {
        id: 'generate',
        title: 'Generate files',
        paragraphs: [
          'Click Generate subtitle files. Voicy transcribes mono 16 kHz audio locally and writes SRT and TXT sidecars. Use Reveal SRT or Reveal TXT to open their folder.',
        ],
      },
    ],
    note: 'Temporary audio chunks need extra disk space. The source video stays unchanged.',
  },
  {
    id: 'rough-cut',
    title: 'Rough cut',
    group: 'Tools',
    description: 'Select words in a transcript and export the corresponding media passages.',
    view: 'rough-cut',
    sections: [
      {
        id: 'transcribe',
        title: 'Transcribe media',
        paragraphs: [
          'Choose a video or audio file. Voicy uses FFmpeg and local Whisper to create a word-timed transcript.',
        ],
        links: [{ title: 'Whisper setup', href: '#docs/settings/models' }],
      },
      {
        id: 'selection',
        title: 'Select passages',
        paragraphs: [
          'Play phrases and click or drag across words to choose what to keep. Adjust timing handles before exporting. Manual selection works without an AI provider.',
        ],
      },
      {
        id: 'suggestions',
        title: 'AI suggestions',
        paragraphs: [
          'Use a local LM Studio model or an OpenAI-compatible endpoint for suggested takes. A remote endpoint receives your transcript. The one-off API key is not saved to app settings.',
        ],
      },
      {
        id: 'export',
        title: 'Export',
        paragraphs: [
          'Review the selection and confirm export. Voicy preserves the original and writes review metadata beside the new media file.',
        ],
      },
    ],
  },
  {
    id: 'music-loop',
    title: 'Music loop',
    group: 'Tools',
    description: 'Render an audio loop to an exact duration with fades and crossfades.',
    view: 'music-loop',
    sections: [
      {
        id: 'source',
        title: 'Audio source',
        paragraphs: [
          'Choose an audio file and configure FFmpeg. A rhythmically consistent source section makes the joins less noticeable.',
        ],
      },
      {
        id: 'duration',
        title: 'Target duration',
        paragraphs: [
          'Enter Premiere timecode as HH;MM;SS;FF and choose a frame rate. Use the separate minutes, seconds, and frames fields for precise edits.',
        ],
      },
      {
        id: 'render',
        title: 'Render WAV',
        paragraphs: [
          'Set fade in, fade out, and loop blend. Click Generate exact-length WAV. The output is a 48 kHz WAV.',
        ],
      },
    ],
  },
  {
    id: 'sound-effects',
    title: 'Sound effects',
    group: 'Tools',
    description:
      'Generate sound effects locally with MMAudio, AudioGen, or Stable Audio Open, one prompt or a whole list.',
    view: 'sound-effects',
    sections: [
      {
        id: 'install',
        title: 'Install a model',
        paragraphs: [
          'Each model gets its own Python environment and model folder below the models root (G:\\COMFY_MODELS\\models\\audio when that drive exists). Press Install: Voicy creates the environment, installs the pinned packages, downloads the weights, and records every file with its sha256 in MANIFEST.md there. Model pages: huggingface.co/hkchengrex/MMAudio, huggingface.co/facebook/audiogen-medium, huggingface.co/stabilityai/stable-audio-open-1.0.',
          'Stable Audio Open 1.0 is gated on Hugging Face. Sign in at huggingface.co yourself, accept the licence on the model page, then run huggingface-cli login from its environment (envs\\stable-audio-open\\Scripts) with HF_HOME set to stable-audio-open\\hf under the models root, and press Install again. Voicy never signs in or accepts terms for you.',
        ],
      },
      {
        id: 'generate',
        title: 'Generate one sound',
        paragraphs: [
          'Choose a model, describe the sound, and set duration, seed, variations, and WAV or FLAC. Negative prompts work with MMAudio and Stable Audio Open. Each clip is saved with a JSON sidecar that records the model, version, prompt, seed, duration, sample rate, licence, and time.',
          'Before a run Voicy waits until other programs leave the GPU and the card is cool; a watchdog stops the run on a GPU driver reset, a CUDA error, high temperature, or low memory. Cancel stops the model process and frees the GPU.',
        ],
      },
      {
        id: 'batch',
        title: 'Batch from a sound list',
        paragraphs: [
          'Choose a sound list (.json with a sounds array: id, prompts per model family, durationSeconds, variations, priority). Voicy writes one folder per model and per sound id. Batches resume: finished clips are skipped.',
          'The same engine runs without the window: python resources\\sound_effects_cli.py batch --list sound-list.json --model mmaudio,audiogen --out <folder> --priority P1.',
        ],
        code: 'python resources\\sound_effects_cli.py status\npython resources\\sound_effects_cli.py install --model audiogen\npython resources\\sound_effects_cli.py download --model audiogen\npython resources\\sound_effects_cli.py generate --model audiogen --prompt "wooden door creak" --duration 2 --out out',
      },
      {
        id: 'licences',
        title: 'Licences',
        paragraphs: [
          'MMAudio weights and AudioGen medium weights are CC-BY-NC 4.0 (non-commercial). MMAudio also uses the apple/DFN5B-CLIP-ViT-H-14-384 text encoder (Apple AMLR licence); AudioGen uses t5-base (Apache 2.0). Stable Audio Open 1.0 uses the Stability AI Community License, which has its own commercial-use conditions. Sounds made with the non-commercial models may not be usable in a product you sell; read each licence before you publish.',
        ],
      },
    ],
  },
  {
    id: 'chat-tts',
    title: 'Chat TTS',
    group: 'Tools',
    description: 'Read relay messages with local F5-TTS or Qwen3-TTS CustomVoice.',
    view: 'chat-tts',
    sections: [
      {
        id: 'engine',
        title: 'Speech engine',
        paragraphs: [
          'Choose F5-TTS or Qwen3-TTS 1.7B CustomVoice and configure the matching Python environment. F5-TTS uses CUDA and a reference recording; Qwen CustomVoice uses built-in speakers.',
        ],
      },
      {
        id: 'relay',
        title: 'Connect a relay',
        paragraphs: [
          'Enter your relay URL and a dedicated shared token, then Save and connect. Use wss:// for a remote relay; ws:// is allowed for loopback development. Voicy does not include a bot or relay server.',
        ],
        code: '{ "type": "auth", "token": "your-relay-token" }\n{ "type": "authenticated" }\n{ "type": "chat", "text": "Hello from chat" }',
      },
      {
        id: 'voice',
        title: 'Configure a voice',
        paragraphs: [
          'For F5-TTS, choose a clean 5–12 second reference and confirm its exact transcript. Save named voices to reuse them. For Qwen CustomVoice, choose a speaker, language, and delivery instructions.',
        ],
      },
      {
        id: 'test',
        title: 'Test & route audio',
        paragraphs: [
          'Test the voice or export a WAV before enabling chat read-aloud. Capture the Windows default output in OBS, or route it through a virtual audio cable.',
        ],
      },
    ],
    note: 'Use a separate relay secret. Voicy stores it through OS-encrypted safeStorage; the renderer only receives whether a token is saved.',
  },
  {
    id: 'thumbnail',
    title: 'Thumbnail',
    group: 'Tools',
    description: 'Compose image and text layers and export a PNG.',
    view: 'thumbnail',
    sections: [
      {
        id: 'project',
        title: 'Project & layers',
        paragraphs: [
          'Create a project, choose a canvas size, and upload assets. Drag layers to move them; use handles to resize and rotate. The layer list controls visibility and stacking order.',
        ],
      },
      {
        id: 'titles',
        title: 'Titles',
        paragraphs: [
          'Paste or import a script. Generate suggestions locally or with the LM Studio model selected in Summaries, then choose one to apply.',
        ],
        links: [{ title: 'LM Studio setup', href: '#docs/summaries/server' }],
      },
      {
        id: 'faces',
        title: 'Faces & background removal',
        paragraphs: [
          'Face Studio requires your OpenAI API key. Remove BG requires the isolated RMBG environment, acceptance of its model terms, and a Hugging Face read token. The downloaded model is reused locally.',
        ],
      },
      {
        id: 'export',
        title: 'Export PNG',
        paragraphs: ['Export the finished canvas to a PNG file or copy it to the clipboard.'],
      },
    ],
    note: 'RMBG 2.0 requires a BRIA commercial license for commercial use. Provider credentials are stored locally through Voicy’s credential storage.',
  },
  {
    id: 'downloader',
    title: 'Downloader',
    group: 'Tools',
    description: 'Save public videos, silent footage, MP3 audio, or selected time ranges.',
    view: 'downloader',
    sections: [
      {
        id: 'setup',
        title: 'Install the engine',
        paragraphs: [
          'Install or update the managed yt-dlp engine, or select your own executable. Configure FFmpeg for merging, previews, clipping, and MP3 conversion. Engine setup installs managed Deno when a suitable JavaScript runtime is missing.',
        ],
      },
      {
        id: 'formats',
        title: 'URL & formats',
        paragraphs: [
          'Paste a public video URL and click Check. Choose video and audio formats. Select No audio for silent footage, or No video for MP3.',
        ],
      },
      {
        id: 'range',
        title: 'Time range & batches',
        paragraphs: [
          'Enable Download a time range and set Start and End. Play range previews the selection. Recent videos downloads the first N entries from a channel or playlist in its listed order.',
        ],
      },
      {
        id: 'history',
        title: 'Output & history',
        paragraphs: [
          'The default output is Downloads/Voicy. Change it in Downloader settings. History retains 500 entries and never deletes downloaded files. Cancel active jobs from Activity or the header.',
        ],
      },
    ],
    note: 'Private, login-only, and age-restricted pages may fail. Voicy does not collect browser cookies or account credentials.',
  },
  {
    id: 'files',
    title: 'Files & privacy',
    group: 'Reference',
    description: 'Storage locations and the integrations that send data outside your PC.',
    sections: [
      {
        id: 'storage',
        title: 'Local storage',
        paragraphs: [
          'Whisper models: %APPDATA%\\Voicy\\models. Runtime: %APPDATA%\\Voicy\\runtime\\whisper.cpp. Transcripts and summaries: %APPDATA%\\Voicy\\recordings. General settings: config.json.',
          'Thumbnail sessions and their encrypted credentials use thumbnail-session.sqlite. Downloader history is saved in the app data downloader folder.',
        ],
      },
      {
        id: 'network',
        title: 'Network connections',
        paragraphs: [
          'Whisper inference runs locally. Downloads contact model or media hosts. LM Studio uses your configured server. Remote AI requests send their input to the selected provider. Chat TTS connects to your chosen relay.',
        ],
      },
      {
        id: 'credentials',
        title: 'Credentials',
        paragraphs: [
          'The relay token uses OS-encrypted safeStorage. Thumbnail credentials are encrypted locally. Do not commit tokens, keys, recordings, models, or generated media to source control.',
        ],
      },
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    group: 'Reference',
    description: 'Checks for missing runtimes, failed media jobs, and disconnected services.',
    sections: [
      {
        id: 'dictation',
        title: 'Dictation unavailable',
        paragraphs: [
          'Confirm that the runtime and transcription model show as downloaded. Check microphone permissions and the selected device. No words appear during recording; press Stop to transcribe. If transcription fails, the error message gives the saved audio folder.',
        ],
        links: [{ title: 'Open Dictation', href: '#settings' }],
      },
      {
        id: 'models',
        title: 'No AI models listed',
        paragraphs: [
          'Start the LM Studio server, load a model, verify the endpoint, and click Refresh models. For remote requests, check the URL and use a valid key.',
        ],
        links: [{ title: 'Open Summaries', href: '#summaries' }],
      },
      {
        id: 'media',
        title: 'Media job failed',
        paragraphs: [
          'Select a working ffmpeg.exe or install FFmpeg on PATH. For downloads, update yt-dlp. Read the job error to identify the stage that failed.',
        ],
        links: [
          { title: 'Open Downloader', href: '#downloader' },
          { title: 'Open Video subtitles', href: '#video-subtitles' },
        ],
      },
      {
        id: 'tts',
        title: 'Chat TTS unavailable',
        paragraphs: [
          'Check the relay URL and token, its authenticated response, the Python path, and the dependencies for your selected speech engine. If OBS cannot hear speech, check the Windows output device and OBS Desktop Audio.',
        ],
        links: [{ title: 'Open Chat TTS', href: '#chat-tts' }],
      },
    ],
  },
  {
    id: 'video',
    title: 'Video workspace',
    group: 'Tools',
    view: 'video',
    description: 'Face swapping, transcript cuts and subtitles in one workspace.',
    sections: [
      {
        id: 'tools',
        title: 'Choose a video tool',
        paragraphs: [
          'Use Face swap for local GPU face replacement, Rough cut to select takes from a transcript, and Subtitles for SRT and text sidecars. Each tab keeps its inputs and jobs when you switch tools.',
        ],
        links: [
          { title: 'Face swap guide', href: '#docs/face-swap' },
          { title: 'Rough cut guide', href: '#docs/rough-cut' },
          { title: 'Subtitles guide', href: '#docs/video-subtitles' },
        ],
      },
    ],
  },
  {
    id: 'audio',
    title: 'Audio workspace',
    group: 'Tools',
    view: 'audio',
    description: 'Music beds, generated sound effects and local chat voices in one workspace.',
    sections: [
      {
        id: 'tools',
        title: 'Choose an audio tool',
        paragraphs: [
          'Music loop creates exact-length beds, Sound effects generates sounds from prompts, and Chat TTS manages live chat voices. Switching tabs preserves your inputs and running jobs.',
        ],
        links: [
          { title: 'Music loop guide', href: '#docs/music-loop' },
          { title: 'Sound effects guide', href: '#docs/sound-effects' },
          { title: 'Chat TTS guide', href: '#docs/chat-tts' },
        ],
      },
    ],
  },
  {
    id: 'face-swap',
    title: 'Face swap',
    group: 'Tools',
    view: 'face-swap',
    description: 'Free local video face swapping with FaceFusion and an NVIDIA GPU.',
    sections: [
      {
        id: 'setup',
        title: 'Install a model',
        paragraphs: [
          'Open Video → Face swap. In Setup, confirm G:\\COMFY_MODELS, your output folder, and Python. Git, FFmpeg and curl must be available; uv supplies the isolated Python 3.12 environment. Install / repair downloads FaceFusion 3.9.2, CUDA 12 dependencies and the selected model. Other ComfyUI environments are untouched.',
          'HyperSwap A is the recommended starting point. B and C let you compare likeness; InSwapper FP16 is a fast non-commercial research baseline. Model licences apply individually. No subscription or API key is required.',
        ],
      },
      {
        id: 'render',
        title: 'Preview and render',
        paragraphs: [
          'Choose a clear, single-person source portrait and a target video. Start with a 3 second preview, then render the video. Audio is retained through AAC encoding. Start time applies to previews and full renders; use zero to export the entire video.',
          'Track reference follows a face selected from the start frame. Face 0 is the largest, face 1 the next largest. Largest face picks the largest face independently in each frame; All faces swaps everyone. If the intended person is absent from the start frame, choose another start time.',
          'Preview and render use the same model and settings. Each output gets a unique MP4 and JSON sidecar. Cancel in the tool or top bar to stop its Python and FFmpeg processes.',
        ],
      },
      {
        id: 'storage',
        title: 'Storage and troubleshooting',
        paragraphs: [
          'Models and the environment live under G:\\COMFY_MODELS\\facefusion\\3.9.2. Outputs default to G:\\COMFY_MODELS\\Outputs\\voicy\\face-swap. Setup is saved independently from other media tools.',
          'Status checks run real CUDA inference. A failed CUDA check disables rendering and gives a diagnostic; install / repair can resume failed downloads. Close other GPU jobs if you run out of VRAM. Portraits and videos are processed locally.',
        ],
      },
    ],
  },
  {
    id: 'models',
    title: 'Model versions & updates',
    group: 'Reference',
    view: 'models',
    description: 'Check the original repositories, pin verified model snapshots, and roll back a selection.',
    sections: [
      {
        id: 'check',
        title: 'Check installed revisions',
        paragraphs: [
          'Open Models in the sidebar. Installed models are detected from their existing caches. Check source checks one model; Check all sources checks the supported catalog. Each row shows the installed revision, latest upstream revision, source link and check time. Failed checks remain visible and do not claim a model is current.',
          'Checks follow the same model repository and variant. A newly released model family in another repository is separate. A repository update affecting only unrelated files does not require redownloading the selected weights. Shared ComfyUI and LM Studio models keep their own management workflows.',
        ],
      },
      {
        id: 'update',
        title: 'Download, pin or update',
        paragraphs: [
          'Check the source first, then choose Update model or Download revision. Pin this revision makes an already current cached model reproducible. The exact commit displayed in the row is used throughout the download, even if the upstream branch changes.',
          'New snapshots go to G:\\COMFY_MODELS\\voicy-models. Files are verified with upstream SHA-256 or Git blob checksums before an atomic selection change. Interrupted downloads can be resumed. Existing caches are retained, and new jobs use the selected snapshot. In-flight speech can finish before its worker adopts the new selection.',
          'Gated models require your existing Hugging Face access. Engine releases and models that execute repository Python code are tracked but require a compatible Voicy integration update for activation.',
        ],
      },
      {
        id: 'rollback',
        title: 'Return to a previous version',
        paragraphs: [
          'Roll back switches to the retained previous local version without downloading. A failed or cancelled download leaves the working selection intact until activation completes. Use Verify / repair if a managed snapshot is damaged. Models stores its local inventory and selections in model-repositories.json in the Voicy app data folder.',
        ],
      },
    ],
  },
];

export function docHref(topic: string, section?: string): string {
  return `#docs/${topic}${section ? `/${section}` : ''}`;
}
export function getDocLocation(hash: string): { topic: string; section?: string } {
  const [, rawTopic, section] = hash.replace(/^#\/?/, '').split('/');
  const topic = rawTopic === 'subtitles' ? 'video-subtitles' : rawTopic;
  const guide = docGuides.find((item) => item.id === topic) ?? docGuides.find((item) => item.id === 'start')!;
  return { topic: guide.id, section: guide.sections.some((item) => item.id === section) ? section : undefined };
}
