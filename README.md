# Voicy

[Latest Windows release](https://github.com/Hotimpulse/voicy/releases/latest) ·
[v0.3.4 release notes](docs/releases/v0.3.4.md) · [Architecture](docs/ARCHITECTURE.md) ·
[Progress](progress/2026-12-26-v0.3.4.md)

Voicy is a Windows 11 desktop creator utility. It records from a selected microphone, transcribes with local
whisper.cpp models, and pastes the cleaned text into the active application. It also includes local-first tools for
summaries, subtitles, rough cuts, exact-length music beds, chat read-aloud, thumbnail composition, and media downloads.

In **Video → Character replacement**, Openjutsu's MiniMax H3 workflow replaces the main
person in a video with a character from a picture through the shared local ComfyUI engine.
See [local setup and generation](docs/CHARACTER_REPLACEMENT.md).

Most processing stays on your computer. Network access is used for model downloads, an LM Studio server you choose,
an optional OpenAI request, a chat relay that you operate, or the media links you download.

## Install and run from source

```powershell
npm install
npm run dev
```

Useful checks before contributing:

```powershell
npm run lint
npm test
npm run build
npm run test:ui
```

The UI regression tests use the last build in a hidden Electron window with a temporary profile.
Install FFmpeg and ffprobe on PATH to include the audio rendering tests in `npm test`.

## Build a Windows installer

```powershell
npm run dist:win
```

Or run the root-level helper from the Voicy folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\rebuild-installer.ps1
```

Use `-Release` to write the production installer to `release` instead of `release-local`.

The packager reuses the Electron runtime installed in `node_modules/electron/dist`, so rebuilding does not
download Electron again. Installing or upgrading dependencies may still download the runtime once.
Check runtime reuse without building an installer with `node scripts/verify-electron-reuse.cjs`.

The unsigned Windows installer is emitted to:

```text
release-local\Voicy-0.3.3-Setup.exe
```

## Publish releases and update installed users

Push a tag such as `v0.3.3` after updating the matching package and lockfile versions and versioned release notes.
Run `node scripts/verify-release.cjs --tag v0.3.3` before tagging. GitHub Actions runs formatting and test checks, builds the Windows
installer, attaches the updater metadata to a published GitHub Release, and makes the upper-right download arrow
update installed users. See [docs/RELEASING.md](docs/RELEASING.md) for the release checklist.

## First launch: local dictation

Open **Settings** and:

1. Select a microphone, choose **Toggle hotkey** or **Push to talk**, and click the **Global hotkey** field to bind a
   shortcut.
2. Download the whisper.cpp runtime. Select and download a final model such as `medium` or `large-v3-turbo`.
3. Dictate for as long as needed, then press **Stop** (or use the toggle hotkey again). Voicy shows recording status
   while you speak; it transcribes the full recording after Stop.
4. Keep **Auto detect** for multilingual speech, or choose a language. Choose **Translate speech to English** only when
   translation is wanted.
5. Focus an editable field in another app and use the shortcut. After Stop, Voicy copies the complete transcript once
   and pastes it once if an editable field is focused. Otherwise, paste it manually with `Ctrl+V`.

Recording has no application duration cap. Audio is saved continuously in bounded WAV segments, and transcription
has no fixed time limit; it can be cancelled. Available disk space and working audio hardware still limit capture
(about 115 MB per hour). Failed or cancelled transcription keeps the saved audio under
`%APPDATA%\Voicy\recordings\audio\<session-id>`; successful sessions remove their temporary audio after delivery.
See [dictation delivery and recovery](docs/STOP_TO_DELIVER_DICTATION.md) for details.

For faster transcription, enable GPU support only with a compatible CUDA-enabled `whisper-cli.exe`. A custom runtime
can be selected in Settings; otherwise Voicy downloads a managed runtime into the app data folder.

## Creator tools

Video tools now share the **Video** workspace (Face swap, Rough cut, Subtitles), and audio tools share **Audio**
(Music loop, Sound effects, Chat TTS). Tabs preserve drafts and running jobs. Older tool links still open the correct tab.

**Models** in the sidebar tracks the original repositories for Qwen CustomVoice, F5-TTS and its Vocos vocoder,
Whisper, the main AudioGen/Stable Audio Open/MMAudio weights, and FaceFusion swap models. It detects existing caches
and displays the installed revision, latest upstream revision, source link, and last-check time. **Check source** or
**Check all sources** fetches metadata; checks keep individual source failures visible. File fingerprints distinguish
changes to the selected model files from unrelated repository edits. New model families published in a different
repository are separate models.

After a check, **Update model** or **Download revision** downloads the exact displayed commit, verifies upstream SHA-256
or Git blob checksums, and selects the completed snapshot. **Pin this revision** makes an existing cached revision
reproducible; **Verify / repair** repairs its managed snapshot. New snapshots live under
`G:\COMFY_MODELS\voicy-models`; existing caches remain in place. The previous selection is retained for **Roll back**.
Cancelled/failed downloads keep their partial files for resuming and leave the working selection intact until activation
finishes. New jobs use the selected files; speech already in progress can finish before its worker adopts the new version.
Selections and check history are stored in `%APPDATA%\Voicy\model-repositories.json`.

Gated model downloads require your existing Hugging Face access and saved read token. FaceFusion engine releases and
RMBG repository changes are monitored, while activation requires a compatible Voicy integration update. Auxiliary audio
encoders, Python packages, shared ComfyUI image models and LM Studio models keep their existing management workflows.
Version management uses a Python 3 standard-library helper, with the configured speech Python or `python` on PATH.
See [model repositories](docs/MODEL_REPOSITORIES.md) for supported sources, selection rules, and rollback behavior.

Checks for this feature: `python -m unittest discover -s resources -p test_model_repositories.py`, `npm test`,
`npm run build`, and the hidden renderer fixture
`node node_modules/electron/cli.js scripts/verify-models-ui.cjs` (clear `ELECTRON_RUN_AS_NODE` first).

- **Summaries** — Start LM Studio's local server, load an instruction-capable model, open **Summaries**, refresh the
  models, and select the one to use. Browse, search, edit, rename, copy, delete, and summarize transcript files.
- **Video Subs** — Choose an `.mp4` or `.mov`, make `ffmpeg` available on `PATH` or choose `ffmpeg.exe`, then generate
  edit-ready `.srt` and timestamped `.txt` sidecars.
- **Video → Face swap** — Run [FaceFusion 3.9.2](https://github.com/facefusion/facefusion/tree/3.9.2) locally on an
  NVIDIA GPU. Compare HyperSwap A/B/C and InSwapper FP16, track a reference face or swap the largest/all faces,
  render a three-second preview, and export a new MP4 with original audio and a JSON settings sidecar. There is no
  subscription or API key. Model licences apply individually: HyperSwap uses ResearchRAIL; InSwapper is for
  non-commercial research. Use a portrait and clip you have permission to edit.
  See [Face swap setup](docs/FACE_SWAP.md).
- **Rough Cut** — Choose a video or audio source, transcribe it, review the word-timed transcript, and manually select
  or optionally suggest passages with local LM Studio or a one-off OpenAI request before confirming the export.
- **Music Loop** — Choose a source audio file, enter a Premiere-style `HH;MM;SS;FF` duration, adjust fades and
  crossfade, and generate an exact-length WAV bed.
- **Sound effects** — Install MMAudio, AudioGen medium, or Stable Audio Open (gated: you unlock it on Hugging Face
  yourself), generate sound effects from a prompt with seed, variations, and WAV/FLAC output plus a JSON sidecar, or run a
  resumable batch from a sound list. A headless command line uses the same engine. Two of the models are non-commercial;
  see [Sound effects](docs/SOUND_EFFECTS.md) for licences, folders, and GPU safety.
- **Thumbnail** — Create a local project, compose image/text/arrow layers, import a script for ten title suggestions,
  and export or copy a PNG. Face Studio and RMBG are optional integrations that use keys or tokens you provide.
- **Downloader** — Inspect a public video link, select exact video/audio formats, save video, silent footage, or MP3,
  preview and trim a range, download recent channel/playlist entries, and revisit files in persistent history.
  Quality preferences and the output folder are saved. See [Downloader setup](docs/DOWNLOADER.md).

### Local face swap setup

Open **Video → Face swap → Setup & storage**. Model storage defaults to `G:\COMFY_MODELS`; the isolated engine,
Python environment, model weights, and download caches live under `G:\COMFY_MODELS\facefusion`. Video exports
default to `G:\COMFY_MODELS\Outputs\voicy\face-swap`. Settings are stored in `%APPDATA%\Voicy\face-swap.json`.

Install Git for Windows, FFmpeg (including ffprobe), and Windows curl. A working bootstrap `python` is needed;
[uv](https://docs.astral.sh/uv/getting-started/installation/) supplies Python 3.12 if necessary. Alternatively,
select a Python 3.12 executable in Setup. **Install selected model** downloads a pinned official FaceFusion checkout,
CUDA 12 dependencies, and the selected weights. **Install / repair** verifies and repairs that model's files.
The installer checks upstream model hashes and retries the official Hugging Face mirror when needed. This environment
is separate from ComfyUI, Whisper, and the speech/audio model environments.

Choose a single-person source portrait and a target video, then preview before rendering. **Start time** applies to
both preview and full export; keep it at zero to render the entire video. With reference tracking, face index 0 is
the largest face at the chosen start frame. A missing reference face produces an error before rendering.

Status checks execute a real CUDA convolution, including Windows cuDNN library loading. Rendering fails explicitly
if CUDA cannot initialize; the swap does not silently fall back to CPU. Cancellation stops the owned Python/FFmpeg
process tree and removes that render's partial output and temporary frames. Export fails if an input audio stream
cannot be retained. Input videos and portraits stay on this computer; first-time setup downloads code and weights.

Check the integration with `npm test` and `npm run build`. After building, run the isolated renderer checks with
`node node_modules/electron/cli.js scripts/verify-media-workspaces-ui.cjs` (clear `ELECTRON_RUN_AS_NODE` first).
Real GPU checks use FaceFusion's public test assets; generated test files stay under `tmp/face-swap-check`.

## Chat TTS: use your own relay or bot

Chat TTS does not ship a Twitch bot and does not need your bot's Twitch OAuth credentials. Voicy connects to a
WebSocket relay that you operate, authenticates with a shared token, and runs F5-TTS locally. You can connect any bot
or chat source that publishes the documented message shape; it does not have to be Twitch or a particular bot project.

See [docs/CHAT_TTS_SETUP.md](docs/CHAT_TTS_SETUP.md) for the relay protocol, TLS requirements, F5-TTS environment,
voice-reference setup, and OBS routing.

## Local files and privacy

Voicy stores user data under `%APPDATA%\\Voicy`:

- `models\\` — downloaded Whisper models;
- `runtime\\whisper.cpp\\` — the managed Whisper runtime;
- `recordings\\` — transcript and summary text files;
- `config.json` — general app settings;
- `face-swap.json`, `sound-effects.json` — per-tool model and output locations;
- `model-repositories.json` — source-check history, selected snapshots, and retained previous versions;
- `chat-tts-relay-token.bin` — the Chat TTS token encrypted with the operating system credential store;
- `thumbnail-session.sqlite` — local projects and encrypted Thumbnail credentials.

Chat TTS voice references, generated temporary WAV files, transcripts, and optional API credentials are not sent to the
Voicy project. Do not commit voice recordings, `.env` files, API keys, relay tokens, or model files.

Current implementation details live in [Architecture](docs/ARCHITECTURE.md). Dated audits and research remain historical
records; [the v0.3.2 progress report](progress/2026-12-04-local-models-and-release.md) records the completed work and its
validation. Repository formatting excludes local build outputs, Python environments, and temporary UI/media fixtures.
