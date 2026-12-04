# Voicy refactor and feature pass

Date: 12-09-26  
Source audit: `progress/findings.md` (2026-08-31)

This progress pass records the implemented refactors and features that followed the audit.

Follow-through: [v0.3.0 progress, 2026-12-04](2026-12-04-local-models-and-release.md) records the current media workspaces,
local face swapping, model version management, stop-to-deliver dictation and release gates. Some descriptions below,
including live transcription and the earlier updater design, are historical; see [current architecture](../docs/ARCHITECTURE.md).

## Security, privacy, and lifecycle

- Pinned RMBG 2.0 to model revision `94cba2d85601297da7332f9882f313bd339d1a1d` and moved its Python dependencies into the reviewed `resources/rmbg-requirements.txt` file.
- Added a separate local RMBG virtual environment, progress reporting, cancellation, temporary-file cleanup, offline inference after model download, and removal of inherited Hugging Face credentials from worker environments.
- Replaced the session-wide Electron display-capture grant with an explicit, short-lived authorization policy tied to the local Voicy renderer. Empty source lists and source-enumeration failures now fail closed.
- Added a renderer Content Security Policy, denied Electron child-window creation by default, guarded unexpected navigation, and routed approved Hugging Face links through the operating-system browser.
- Removed the chat relay token from `AppConfig` and renderer state. Legacy plaintext tokens migrate to Electron `safeStorage`, the renderer receives only a presence status, and token replacement/clearing uses dedicated IPC. Relay URLs require `wss://`, except for loopback development URLs, and invalid-config backups omit the old secret.
- Made updates commit-addressable: the build records its source SHA, the updater fetches and checks out the exact full commit in detached mode, verifies `HEAD` before installing, logs failures, and reports update status in the app. Added the root installer rebuild helper and an installed-app tray uninstaller flow.
- Fixed quit behavior with an application-level `before-quit` flag so settings-window hide-on-close no longer vetoes tray quit or updater shutdown. Dictation, chat TTS, update polling, and other resources now clean up during shutdown.
- Added validation at IPC boundaries for model IDs, streamed audio, AI settings, thumbnail data URLs, layer counts, image/project sizes, and secret-bearing config patches.
- Moved Vite build tooling into development dependencies and added the shared Prettier configuration.

## Jobs, cancellation, and persistence refactors

- Expanded `JobManager` around `AbortController`, progress/status snapshots, single terminal transitions, cancellation state, and bounded terminal history.
- Added `ProcessRunner` with bounded stdout/stderr capture, timeouts, abort handling, process-tree termination on Windows, structured errors, and cleanup paths.
- Threaded cancellation and timeout handling through Whisper model/runtime downloads, local transcription, summaries, subtitle generation, thumbnail title/face/RMBG operations, and Python worker execution. Partial downloads and temporary media are removed on failure or cancellation.
- Added atomic, queued configuration writes with schema migration and validation for the live-transcription interval. Legacy secret sanitization happens before normal persistence.
- Added job and update indicators to the top bar, including a cancel action for active jobs, and kept loaded workspace tabs mounted so switching sections does not discard in-flight state.

## Two-tier dictation and audio capture

- Added a low-latency live transcription path using `whisper-server.exe`, with local health checks, model/runtime fingerprinting, request deadlines, abort support, and graceful fallback.
- Added separate live and final Whisper model settings, live-model download/status controls, configurable 300–700 ms partial intervals, and an optional accurate final pass.
- Reworked recording capture around an interactive `AudioContext`/`AudioWorklet` with 40 ms chunks, microphone plus optional desktop audio mixing, 16 kHz resampling, and a ScriptProcessor fallback.
- Added noise-floor/VAD gating, pre-roll, end-of-speech detection, maximum segment limits, partial transcript updates, and session-scoped cancellation.
- Added `LiveTextInserter`, which detects whether the original focus is an editable control, inserts only the changed suffix/tail, checks the original foreground window before sending keys, removes temporary text on cancellation, and preserves the final transcript in the clipboard.
- Added coverage for audio resampling/WAV encoding/RMS gating and live/final text-edit behavior.

## Rough Cut refactor

- Rebuilt Rough Cut around a verbatim, word-timed transcript instead of an opaque preselected draft. It now supports video and audio sources, long-form chunk timeline offsets, overlap deduplication, language/translation settings, and complete transcript recovery safeguards.
- Added manual word-level selection with click/drag toggles, phrase playback, persistent selection drafts, Premiere-style timecodes, configurable handles/join tolerance/minimum clip length, and a review-first render flow.
- Added optional LM Studio or OpenAI auto-selection with selectable reasoning effort and editor agents (`tight-cut`, `story-editor`, and `gentle-cleanup`). AI responses are constrained to exact source-word ranges, batched, retried when sparse or slow, deduplicated, kept chronological, and rejected when they collapse long-form coverage.
- Added video-without-audio and audio-only render graphs, preview output, explicit confirm-to-export, final-copy output, edit-decision JSON, and review transcript artifacts.
- Added extensive rough-cut tests for timeline offsets, chunking, audio/video filter construction, recovery, duplicate suppression, coverage checks, and story ordering.

## Thumbnail Studio

- Added a local SQL.js-backed thumbnail project store with project creation, project rail, autosave, deletion, local titles/layers, and encrypted OpenAI/Hugging Face credentials.
- Added a layered canvas with image/background/face/text/arrow layers, multi-select movement, resize handles, rotation with snapping, flips, visibility, stack ordering, undo, Google Fonts loading, presets/templates, headline presets, PNG export, and clipboard copy.
- Added script import and ten headline suggestions from either a deterministic local generator or the configured LM Studio model.
- Added Face Studio for six OpenAI image-edit reaction variations with per-request timeout, cancellation, progress, and local project-layer insertion.
- Added local RMBG 2.0 installation and background removal with gated-model guidance, isolated dependencies, secure Hugging Face token storage, and image/pixel/project-size limits at upload and IPC boundaries.

## Creator workflow and UI features

- Added an in-app Docs section covering setup, local speech, summaries, subtitles, Rough Cut, Music Loop, Chat TTS, Thumbnail Studio, hardware, storage, and privacy guidance. The former Progress route now resolves to Docs.
- Added a redesigned shared top bar and navigation for Settings, Summaries, Video Subs, Rough Cut, Music Loop, Chat TTS, Thumbnail, and Docs, plus update state, active-job state, and dictation status.
- Improved the always-on-top dictation card so it remains non-focusable, remembers its position, resizes for active states, and can be toggled from the tray/context menu without interrupting the active text field.
- Expanded Chat TTS settings with secure relay-token management, connection/reconnect status, voice testing, and F5-TTS WAV export. The worker now normalizes spoken text, adds safe silence padding, and keeps the CUDA model loaded for queued messages.
- Improved Summaries with virtualized/searchable transcript and summary lists, local LM Studio model refresh, view/edit/save, rename, copy, delete, reveal, and cancellable background generation.
- Improved Video Subs with explicit language handling, cancellable ffmpeg/Whisper processing, progress/error reporting, and SRT/TXT output management.
- Kept Music Loop’s exact-duration creator workflow with Premiere-style frame timecode input, fade/crossfade controls, progress, collision-safe WAV output, and reveal/open-folder actions.
- Added safer media/file IPC helpers, route navigation events, and renderer-side media previews for review workflows.
- Removed the stale `external/hot_bot` tree entry and retired the old standalone Progress page in favor of the shared Docs workspace.

## Supporting documentation and tests

- Updated the README with installer rebuild instructions, runtime/model setup, live transcription guidance, video subtitle behavior, Chat TTS setup, and GPU notes.
- Added design/reference notes for the two-tier streaming dictation and Thumbnail Studio workflows.
- Added automated coverage for `JobManager`, `ProcessRunner`, streaming audio helpers, live text insertion, summaries, and the expanded Rough Cut algorithms.
