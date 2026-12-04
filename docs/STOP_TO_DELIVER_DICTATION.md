# Stop-to-deliver dictation

Implemented 2026-11-13. Supersedes the streaming dictation workflow.

The regression came from wiring live Whisper updates into `LiveTextInserter.update`, which wrote the clipboard
and pasted/replaced transcript tails while recording. The final pass edited those words again. The former tests
covered string differences but did not exercise the controller through clipboard and keyboard output.

Dictation now follows this sequence:

1. Capture microphone/optional desktop audio until the user stops. The overlay is a single microphone button with a
   recording glow and processing color, without status text. Drag the microphone itself to reposition it; an ordinary
   click controls dictation, and right-click opens the menu with mute/unmute. Its position is saved between launches.
2. Acknowledge small PCM chunks after saving them to disk. Flush the AudioWorklet's remaining partial chunk on Stop
   and wait for all pending writes. The renderer never assembles a recording-sized buffer.
3. After Stop, transcribe all saved WAV segments in order with the selected local Whisper model, then assemble and
   clean the complete transcript. Legacy live/accuracy settings cannot bypass this step.
4. Save the complete text to history, copy it to the clipboard once, and attempt one Ctrl+V if Windows accessibility
   identifies the current focused control as editable. Recheck its window, control identity, and editability immediately
   before the keystroke. The overlay remains nonfocusable so its Stop button preserves an external field's focus.
5. Reject duplicate finalization, cancelled operations, and callbacks from an older session. No partial transcript is
   delivered if any audio segment or transcription step fails.

The five-minute WAV segment size bounds file/inference memory and avoids WAV's 32-bit length ceiling; it does not
stop recording. Segments contain consecutive audio without overlapping samples. Whisper processes each segment,
so recognition near a segment boundary can still be imperfect, as can recognition anywhere in the recording.
There is no cloud provider quota and no application recording or transcription deadline. Local hardware, free disk
space, microphone permissions, app/OS termination, and model/runtime failures remain technical constraints.

Capture uses approximately 115 MB/hour at 16 kHz mono PCM16. Every acknowledged audio chunk updates its WAV header,
making the saved data playable before Stop. Failed or cancelled sessions retain their WAV files in
`<Electron userData>/recordings/audio/<session-id>/` (normally `%APPDATA%\Voicy\recordings\audio\`). The error/cancel
message includes this directory. The files can be replayed or transcribed again with whisper-cli; successful delivery
removes that session's temporary audio. Unacknowledged audio cannot be guaranteed after a device failure, full disk,
process crash, or power loss. Retained failed recordings are local user data and may be removed manually.
If no words are recognized, the audio is also retained. A history-save failure still permits final clipboard/paste
delivery and retains the audio for recovery.

If Windows cannot identify an editable field, focus changes during delivery, an elevated app rejects synthetic input,
or accessibility/paste is unsupported, use the complete clipboard copy for manual paste. Voicy never forces focus
back to an older window. A speech-recognition engine can make recognition errors; preserving the complete audio
does not guarantee a verbatim transcript.

## Verification

`npx vitest run src/main/dictation/dictationController.test.ts` reproduced the original output bug before the fix:
one live update caused three clipboard writes during recording. The same regression now checks silence during
recording and one complete final copy/paste. Additional checks cover ordered multi-segment completion, duplicate
finishes, stale/cancelled sessions, clipboard-only delivery, a failed later segment, continued recording across
48 simulated hours, sample preservation on disk, storage errors, and the actual worklet's final partial buffer.
Native Windows checks execute focus detection, parse/compile the paste helper, and reject a changed target without
sending keyboard input. Controller tests use the real output implementation with clipboard/OS calls mocked;
microphone recognition and pasting into a human-operated application were not exercised manually.

Changes to main/preload code require restarting the running app. `npm run build` creates local output; an installed
copy needs a newly built/installed package (`npm run dist:win`) to receive the change.

## Files changed

- `src/main/dictation/dictationController.ts` and its new regression test — session orchestration and one complete delivery.
- `src/main/insertion/pasteText.ts` and its tests — one final clipboard write and guarded paste, without tail edits.
- `src/main/recordings/dictationAudioStore.ts` and its tests — bounded disk-backed recording and recovery.
- `src/main/transcription/localWhisperTranscriber.ts` and its new tests — file-based, cancellable final transcription without a fixed deadline.
- `src/main/app/bootstrap.ts` — stop starting/reconfiguring the live server.
- `src/main/ipc/registerIpc.ts`, `src/preload/index.ts`, `src/shared/types.ts` — acknowledged audio persistence and session-only finish messages.
- `src/renderer/src/shared/lib/wavRecorder.ts` and its tests — incremental capture, final-buffer flush, pending-write drain.
- `src/renderer/src/widgets/overlay/OverlayWidget.tsx` — single-microphone recording UI and complete-session finalization.
- `src/renderer/src/pages/settings/SettingsPage.tsx`, `src/renderer/src/pages/docs/guides.ts`, `README.md` — remove live controls/instructions and explain final delivery.
- This document and `docs/STREAMING_DICTATION_TWO_TIER_2026-08-25.md` — current behavior, recovery, verification, and superseded design notice.
