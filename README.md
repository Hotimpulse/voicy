# Voicy

Voicy is a Windows 11 desktop creator utility. It records from a selected microphone, transcribes with local
whisper.cpp models, and pastes the cleaned text into the active application. It also includes local-first tools for
summaries, subtitles, rough cuts, exact-length music beds, chat read-aloud, and thumbnail composition.

Most processing stays on your computer. Network access is used for model downloads, an LM Studio server you choose,
an optional OpenAI request, or a chat relay that you operate.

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
```

## Build a Windows installer

```powershell
npm run dist:win
```

Or run the root-level helper from the Voicy folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\rebuild-installer.ps1
```

Use `-Release` to write the production installer to `release` instead of `release-local`.

The unsigned Windows installer is emitted to:

```text
release\Voicy-0.1.0-Setup.exe
```

## Publish releases and update installed users

Push a tag such as `v0.2.0` after updating the matching `package.json` version. GitHub Actions builds the Windows and
macOS installers, attaches the updater metadata to a published GitHub Release, and makes the upper-right download
arrow update installed users. See [docs/RELEASING.md](docs/RELEASING.md) for the release checklist and macOS signing
requirements.

## First launch: local dictation

Open **Settings** and:

1. Select a microphone, choose **Toggle hotkey** or **Push to talk**, and click the **Global hotkey** field to bind a
   shortcut.
2. Download the whisper.cpp runtime. Select and download a final model such as `medium` or `large-v3-turbo`.
3. Leave **Live partial transcription** enabled for replaceable words while you speak. Select and download a separate
   live model such as `base`; the final model is used for the finished transcript.
4. Keep **Auto detect** for multilingual speech, or choose a language. Choose **Translate speech to English** only when
   translation is wanted.
5. Focus an editable field in another app and use the shortcut. Voicy inserts the final transcript and leaves it in the
   clipboard for a later `Ctrl+V`.

For faster transcription, enable GPU support only with a compatible CUDA-enabled `whisper-cli.exe`. A custom runtime
can be selected in Settings; otherwise Voicy downloads a managed runtime into the app data folder.

## Creator tools

- **Summaries** — Start LM Studio's local server, load an instruction-capable model, open **Summaries**, refresh the
  models, and select the one to use. Browse, search, edit, rename, copy, delete, and summarize transcript files.
- **Video Subs** — Choose an `.mp4` or `.mov`, make `ffmpeg` available on `PATH` or choose `ffmpeg.exe`, then generate
  edit-ready `.srt` and timestamped `.txt` sidecars.
- **Rough Cut** — Choose a video or audio source, transcribe it, review the word-timed transcript, and manually select
  or optionally suggest passages with local LM Studio or a one-off OpenAI request before confirming the export.
- **Music Loop** — Choose a source audio file, enter a Premiere-style `HH;MM;SS;FF` duration, adjust fades and
  crossfade, and generate an exact-length WAV bed.
- **Thumbnail** — Create a local project, compose image/text/arrow layers, import a script for ten title suggestions,
  and export or copy a PNG. Face Studio and RMBG are optional integrations that use keys or tokens you provide.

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
- `chat-tts-relay-token.bin` — the Chat TTS token encrypted with the operating system credential store;
- `thumbnail-session.sqlite` — local projects and encrypted Thumbnail credentials.

Chat TTS voice references, generated temporary WAV files, transcripts, and optional API credentials are not sent to the
Voicy project. Do not commit voice recordings, `.env` files, API keys, relay tokens, or model files.

## Before publishing changes

Review `git status --short` and the complete diff before staging. The repository ignores local environments, release
outputs, credential files, and the `external/` folder so companion projects cannot be added accidentally. If a real
credential was ever committed, rotate it and remove it from Git history before making the repository public; deleting a
file in the latest commit alone does not invalidate an exposed secret.
