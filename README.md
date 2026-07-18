# Voicy

Voicy is a lightweight Windows 11 dictation app built with Electron, React, and TypeScript. It records from a selected microphone, transcribes with a local whisper.cpp model, then pastes the cleaned text into the active application.

## Run

```powershell
npm install
npm run dev
```

## Build an installer

```powershell
npm run dist:win
```

The unsigned Windows installer is emitted to:

```text
release\Voicy-0.1.0-Setup.exe
```

## Local Whisper Setup

Voicy downloads whisper.cpp model files into the app data folder and verifies them with the SHA-1 hashes listed by whisper.cpp. Offline transcription also needs the whisper.cpp runtime, because whisper.cpp ships inference binaries separately from the model files.

In Settings:

1. Pick a model such as `Medium`.
2. Click `Download selected model`.
3. Click `Download whisper.cpp runtime`, or choose an existing `whisper-cli.exe`.
4. Keep `Spoken language` on `Auto detect` for multilingual dictation, or choose a language explicitly.

Click the `Global hotkey` field and press a shortcut to rebind dictation, for example `Control+Alt+D`.

## Output Behavior

- `Transcribe as spoken`: preserves the spoken language when Whisper detects it correctly.
- `Translate speech to English`: uses Whisper's built-in translation task.

## Twitch chat read-aloud

Voicy can receive Twitch messages from the companion `hot_bot` VPS process and read them through local F5-TTS/CUDA inference. The model stays loaded between messages and speech is serialized through a bounded queue. See [docs/CHAT_TTS_SETUP.md](docs/CHAT_TTS_SETUP.md) for VPS relay, TLS proxy, PM2, voice-reference, and OBS audio setup.

## Video Subtitle Generation

The `Video Subs` tab creates Adobe Premiere, After Effects, and DaVinci-friendly subtitle sidecars from local `.mp4` and `.mov` files. It uses `ffmpeg` to extract 16 kHz mono WAV chunks, then runs local `whisper-cli.exe` over each chunk with timestamp offsets before writing:

- `{video_name}_subtitles.srt`
- `{video_name}_subtitles.txt`

Use the same local Whisper model and runtime setup from Settings. Leave `ffmpeg` as `ffmpeg` when it is available on your PATH, or choose a specific `ffmpeg.exe` in the Video Subs tab.

Models are stored under:

```text
%APPDATA%\Voicy\models
```

The managed runtime is stored under:

```text
%APPDATA%\Voicy\runtime\whisper.cpp\Release\whisper-cli.exe
```

Local transcription speed depends heavily on the selected model and CPU. For faster results, try `large-v3-turbo`, a `q5_0` quantized model, or a smaller model. Increase CPU threads in Settings if your machine has cores available.

For NVIDIA GPU acceleration, install CUDA and use a `whisper-cli.exe` built with CUDA support:

```powershell
cmake -B build -DGGML_CUDA=1
cmake --build build -j --config Release
```

Then choose that CUDA-enabled `whisper-cli.exe` in Voicy Settings. Keep `Use GPU when supported` enabled. The managed runtime downloader is convenient, but a custom CUDA build is the right path for an RTX 3090.

## Notes

- Toggle mode uses Electron global shortcuts.
- Push-to-talk mode uses a small Windows PowerShell key-state monitor so the app can detect key release globally without native Node modules.
- Text insertion writes the transcript to the clipboard, then sends a Windows paste command so the same text remains available for a later Ctrl+V.
- The Summaries tab includes transcript and summary search, editing, rename, delete, copy, and recordings-folder access.
