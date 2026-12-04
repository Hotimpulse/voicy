# Two-tier streaming dictation

**Date:** 2026-08-25  
**Status:** Superseded by [stop-to-deliver dictation](STOP_TO_DELIVER_DICTATION.md) on 2026-11-13.

This document records the former streaming design. Active dictation no longer starts a live server, shows partial
words, or inserts partial text. The complete transcript is delivered once after Stop.

## Outcome

Voicy now produces replaceable live transcript text while the user is speaking and retains a separate high-accuracy pass when recording stops. The live tier keeps a Whisper model resident in `whisper-server.exe`; the final tier continues to use `whisper-cli.exe` against the complete recording.

This removes model startup from every live update while preserving the existing, reliable final transcription and paste workflow.

## Runtime flow

```text
Microphone / optional desktop mix
  -> AudioWorklet (40 ms Float32 PCM chunks, 16 kHz requested)
  -> Electron IPC
  -> adaptive RMS voice activity detector
  -> speech phrase buffer
  -> warm whisper-server.exe request every 300-700 ms
  -> replaceable partial text in the floating overlay

Recording stop
  -> complete 16 kHz WAV
  -> configured final whisper-cli.exe model
  -> cleaned final transcript
  -> recording history + paste into the previously active application
```

## Live tier

- Audio capture uses `AudioWorklet` where available and falls back to a smaller `ScriptProcessorNode` buffer where necessary.
- The renderer requests a 16 kHz, low-latency `AudioContext`. Any other device rate is resampled before live inference.
- PCM chunks are sent approximately every 40 ms. No temporary audio file is written for live updates.
- An adaptive RMS gate tracks the background noise floor, keeps 240 ms of pre-roll, and ends a phrase after roughly 520 ms of silence.
- Partial inference starts after roughly 520 ms of speech and repeats according to the configured 300, 450, or 700 ms interval.
- A phrase is committed on silence or after 12 seconds, keeping later requests bounded.
- The warm server returns `verbose_json`; high `no_speech_prob` results are discarded to reduce silence hallucinations.
- Partial text is shown only in Voicy. It is replaceable because Whisper may revise recent words as more audio arrives.

The runtime manager now validates both `whisper-cli.exe` and `whisper-server.exe`. When a custom CLI is configured, Voicy first looks for a sibling `whisper-server.exe`, then falls back to the managed runtime.

## Final tier

With **Refine the finished recording with the final model** enabled, the full recording is transcribed with the selected final model after the user stops recording. This result replaces the partial hypothesis, is saved to recording history, and is pasted.

If that final pass fails but live text exists, Voicy uses the live transcript instead of discarding the dictation. If live transcription is disabled or has no usable result, the batch CLI path remains the fallback.

The final pass can be disabled for the lowest end-of-utterance latency. In that mode Voicy waits for the live phrase result; if none is available, it runs the batch path so speech is not lost.

## Model selection

Settings now expose separate model roles:

- **Live partial model:** a smaller model intended for responsiveness. `base` is the default because it is multilingual; `base.en` is preferable for English-only dictation.
- **Final accuracy model:** the existing model selection used for the complete recording.

When the live model is not downloaded, Voicy temporarily uses the downloaded final model for live inference. If neither model is available, live text reports fallback status while final batch behavior remains unchanged.

For the intended two-tier behavior, download `base` or `base.en` as the live model and keep `medium`, `large-v3-turbo`, or another preferred model as the final model.

## Lifecycle and failure handling

- The live model is prewarmed when Voicy starts.
- Relevant model, language, GPU, flash-attention, executable, or translation changes restart the warm server.
- Unrelated configuration changes do not restart it.
- Only one inference request is active at a time; newer partial audio replaces stale queued partial work.
- Phrase-final requests are kept in order.
- Live server startup has a 120-second timeout and inference requests have a 60-second timeout.
- The server binds only to `127.0.0.1` on an ephemeral port.
- The server process is terminated when Voicy exits or its streaming configuration changes.

## Main implementation locations

- `src/renderer/src/shared/lib/wavRecorder.ts` — low-latency capture, PCM chunk callbacks, final 16 kHz WAV.
- `src/preload/index.ts` and `src/main/ipc/registerIpc.ts` — one-way live-audio IPC.
- `src/main/transcription/streamingDictationTranscriber.ts` — VAD, buffering, partial scheduling, phrase commits, model fallback.
- `src/main/transcription/streamingWhisperServer.ts` — persistent process lifecycle, health checks, multipart inference.
- `src/main/dictation/dictationController.ts` — session ownership and live/final fallback policy.
- `src/renderer/src/widgets/overlay/OverlayWidget.tsx` — live transcript display.
- `src/renderer/src/pages/settings/SettingsPage.tsx` — live model, cadence, enablement, and final-refinement controls.

## Verification performed

- TypeScript and production renderer/main/preload compilation.
- Unit coverage for PCM resampling, RMS calculation, and 16 kHz WAV encoding.
- Full project test suite.
- Real `whisper-server.exe` CUDA startup using the installed `large-v1` model.
- Real multipart 16 kHz WAV request against the local `/inference` endpoint.
- Windows installer packaging.

## Known limits

- Whisper is windowed rather than a truly incremental transducer, so recent partial words can change.
- Actual update latency depends on the live model, hardware, and selected cadence. If inference takes longer than the cadence, Voicy coalesces partial requests instead of creating a backlog.
- The adaptive energy VAD is intentionally dependency-free. A future Silero VAD model can improve endpointing in highly variable noise.
- Partial text is displayed in the overlay and only finalized text is pasted, avoiding destructive edits when a hypothesis changes.
