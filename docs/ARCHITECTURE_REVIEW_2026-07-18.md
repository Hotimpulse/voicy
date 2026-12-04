# Voicy Codebase and Architecture Review

**Date:** 2026-07-18  
**Status:** Recommendations only; no implementation changes were made as part of this review.

This is a historical audit. Current implementation is documented in [Architecture](ARCHITECTURE.md), with delivery evidence
in [the v0.3.0 progress report](../progress/2026-12-04-local-models-and-release.md).

## Implementation follow-through — 2026-12-04

| Audit area                    | Current status                                                                                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared jobs/process execution | Implemented for the main managed job flows, including face swapping, repository updates and sound effects; some older process helpers and persistent speech retain dedicated lifecycles.                        |
| Configuration and credentials | Section patches, serialized atomic persistence, recovery backups and encrypted relay/thumbnail credentials are implemented. A general optimistic config-revision protocol remains future work.                  |
| Authoritative feature state   | Job snapshots/events and session-scoped dictation are implemented. Visited renderer views preserve drafts; there is no universal sequenced state-store interface for every feature.                             |
| Dictation and delivery        | Current behavior is durable stop-to-deliver with one final transcript, session rejection and recovery audio. The live-insertion design is superseded.                                                           |
| Model integrity/versioning    | Whisper integrity checks and selected paths, immutable repository snapshots, upstream digest verification, pin/repair and rollback are implemented. Engine/code-dependent updates remain compatibility notices. |
| Large-module decomposition    | The rough-cut decomposition proposed below is still outstanding.                                                                                                                                                |

The original findings and proposals below are retained with their original context and line references.

## Executive summary

Voicy has a sensible Electron foundation and feature-level folder structure. The main reliability risks come from three cross-cutting patterns:

1. configuration is passed and persisted as whole objects rather than validated patches;
2. long-running external processes and network requests do not share a consistent cancellation, timeout, and cleanup model;
3. renderer state depends heavily on transient events instead of queryable, authoritative snapshots.

These patterns create concrete races, possible data loss, intermittent push-to-talk behavior, and background operations that can remain busy indefinitely. The highest-value architectural work is therefore a reliability layer for configuration, jobs, process execution, IPC validation, and state synchronization. Large feature modules—especially the rough-cut pipeline—can then be split safely behind those boundaries.

## Current architecture

The application currently consists of:

- an Electron main process that acts as the composition root and owns configuration, windows, hotkeys, recordings, downloads, transcription, TTS, and creator-tool services;
- a typed preload bridge that exposes IPC commands and event subscriptions to the renderer;
- a React renderer containing the floating recording overlay and hash-routed settings/tool pages;
- external processes for Whisper, ffmpeg/ffprobe, PowerShell integration, and the Python F5-TTS worker;
- local filesystem persistence under Electron's application data directory.

This is an appropriate overall shape for the product. The improvements below focus on making the boundaries explicit and reliable rather than replacing Electron or React.

## Prioritized bug findings

### 1. Configuration changes can overwrite each other or corrupt the config file

**Priority:** High

Renderer pages load the entire `AppConfig`, mutate one field, and send the whole object back. The overlay independently saves its position using another full config snapshot. A page holding an older snapshot can therefore overwrite a newer overlay position or changes made elsewhere. Rapid field changes can also start concurrent writes to the same file.

Relevant locations:

- `src/main/config/configStore.ts`, especially `save()` around lines 34–39;
- `src/renderer/src/pages/settings/SettingsPage.tsx`, especially `updateConfig()` around lines 88–93;
- the equivalent full-config update helpers in the Video Subtitles, Rough Cut, Music Loop, Summaries, and Chat TTS pages;
- `src/main/windows/windowManager.ts`, especially `persistOverlayPosition()` around lines 171–175.

Writes are performed directly against `config.json`, without serialization or a temporary-file-plus-rename transaction. Concurrent writes can leave a truncated or malformed file.

`ConfigStore.load()` also catches every error and writes defaults over the existing configuration. A malformed file, permission problem, or transient read error can therefore destroy recoverable user settings instead of preserving or backing up the original file.

**Recommended correction:**

- expose section-specific or typed patch commands instead of accepting a complete config object;
- merge every patch against the latest main-process state;
- validate the result with a runtime schema;
- serialize writes through a single persistence queue;
- write to a temporary file, flush it, and atomically rename it over the destination;
- distinguish `ENOENT` from parse, permission, and I/O errors;
- back up malformed configuration before recovering with defaults.

### 2. Push-to-talk accepts partially unsupported shortcuts

**Priority:** High

The Settings UI permits named keys such as arrows, Delete, Backspace, Home, End, Page Up, and Page Down. The push-to-talk parser does not support all of them and silently removes unknown parts. For example, `Ctrl+Alt+Up` can become only `Ctrl+Alt`, causing recording to activate when just those modifiers are held.

Relevant locations:

- `src/main/hotkeys/hotkeyHoldMonitor.ts`, especially `parseAccelerator()` around lines 49–60;
- `src/renderer/src/pages/settings/SettingsPage.tsx`, especially `normalizeShortcutKey()` around lines 430–452.

The monitor also treats each stdout data chunk as a complete set of lines. Node streams do not preserve line boundaries, so `down\n` or `up\n` can be split across chunks and missed. Unexpected PowerShell process exit is not reported or restarted.

**Recommended correction:**

- maintain one shared accelerator definition used by both the UI and the monitor;
- reject the entire shortcut when any component is unsupported;
- parse stdout with `readline` or a persistent line buffer;
- listen for process exit and surface a feature error;
- optionally restart the monitor with bounded backoff;
- add table-driven tests for every supported accelerator.

### 3. External operations can hang indefinitely

**Priority:** High

LM Studio requests do not use an abort signal or timeout. TTS worker requests remain pending forever if Python stays alive but never sends a response. Most ffmpeg, ffprobe, Whisper, download, and PowerShell operations do not share cancellation or timeout behavior.

Relevant locations include:

- `src/main/summaries/lmStudioSummarizer.ts`;
- `src/main/chatTts/chatTtsController.ts`, especially worker request creation around line 201;
- `src/main/video/videoSubtitleGenerator.ts`, especially `runProcess()` around line 160;
- `src/main/video/videoRoughCutGenerator.ts`, especially its process helpers near the end of the file;
- `src/main/audio/musicLoopGenerator.ts`, especially its capture and ffmpeg helpers;
- model and runtime download managers.

Some child processes expose piped stdout without consistently draining it. If a tool produces enough output, the pipe buffer can fill and block the child process.

**Recommended correction:** create a shared process and job layer as described later in this document. Every external operation should have defined cancellation, timeout, output draining, cleanup, and terminal-state behavior.

### 4. Downloaded models are trusted based only on file existence

**Priority:** Medium

The model checksum is verified immediately after download, but later status checks only call `stat()`. A truncated, corrupted, or manually replaced model is marked as downloaded and passed to Whisper.

Relevant location: `src/main/models/modelManager.ts`, especially `getStatus()` around lines 17–26.

**Recommended correction:**

- persist verified size and checksum metadata;
- perform at least a fast size check on every status request;
- re-hash on first use after application start, after file metadata changes, or when the user explicitly verifies a model;
- expose `missing`, `verifying`, `ready`, and `corrupt` model states.

The managed Whisper runtime should similarly have an integrity verification mechanism. Downloading a release archive over HTTPS without a pinned digest does not protect against all corruption or supply-chain failures.

### 5. Transcript filenames can collide

**Priority:** Medium

Transcript IDs have one-second precision. Two saves within the same second use the same path, and the latter write silently replaces the former.

Relevant location: `src/main/recordings/recordingStore.ts`, especially `saveTranscript()` around lines 13–22 and `formatStamp()` around lines 104–111.

**Recommended correction:** include milliseconds and a UUID/random suffix, or allocate filenames with an exclusive-create operation and retry on collision.

### 6. Rough Cut supports MKV internally, but the file picker hides it

**Priority:** Medium

`VideoRoughCutGenerator` accepts `.mkv`, while the shared video file dialog only exposes `.mp4` and `.mov`.

Relevant locations:

- `src/main/video/videoRoughCutGenerator.ts`, `VIDEO_EXTENSIONS` near line 42;
- `src/main/ipc/registerIpc.ts`, video dialog filters around lines 62–68.

**Recommended correction:** add MKV to the rough-cut picker, or use separate subtitle and rough-cut picker commands so each feature advertises exactly the formats it supports.

### 7. Some generated TTS WAV files leak after failure

**Priority:** Medium

Chat TTS removes a generated WAV only after successful playback. A playback error, cancellation, or some synthesis failures can leave files in the temporary directory.

Relevant location: `src/main/chatTts/chatTtsController.ts`, queue processing around lines 175–186.

**Recommended correction:** place output removal in a `finally` block and periodically remove stale files from the Voicy TTS temporary directory at startup.

### 8. Renderer state can be stale when a page opens

**Priority:** Medium

Several pages initialize local status to `idle` or `Ready` and then subscribe only to future events. If a page mounts after a job or dictation transition, it can display stale state until another event arrives.

**Recommended correction:** every feature state API should provide both a current snapshot and a subscription. Renderer hooks should read the snapshot before attaching to updates, or use a sequence number to close the read/subscribe race.

### 9. IPC and persisted configuration lack runtime validation

**Priority:** Medium

TypeScript types disappear at runtime. IPC handlers currently accept renderer-provided config, paths, options, and script items without a common schema validation boundary. A malformed config file or unexpected renderer payload can produce deep `TypeError` failures, invalid process arguments, or inconsistent persisted data.

**Recommended correction:** validate all IPC requests and persisted data using shared schemas. Return structured, user-safe errors and keep detailed diagnostic information in logs.

### 10. Full transcript search does not scale

**Priority:** Low to medium

The Summaries page reads every transcript and summary concurrently into renderer memory to implement search. As the library grows, opening the page can create heavy filesystem activity, IPC traffic, memory usage, and UI stalls.

**Recommended correction:** move search and pagination into the main process, return metadata pages, and load file contents on demand. A small local index can be added later if necessary.

## Architecture improvement plan

### Phase 1: Build a shared background-job and process layer

Create a reusable `ProcessRunner` with:

- `AbortSignal` cancellation;
- explicit soft and hard timeouts;
- stdout and stderr draining;
- bounded log capture;
- Windows process-tree termination when required;
- exit-code normalization;
- guaranteed temporary-file cleanup;
- structured errors containing the command category, job ID, exit code, and safe diagnostic summary.

Build a `JobManager` over it. Each job should have:

- a unique ID;
- a feature and operation type;
- `queued`, `running`, `completed`, `error`, and `cancelled` terminal semantics;
- progress and human-readable status;
- start and update timestamps;
- a cancellation controller;
- exactly one terminal transition.

Use this layer for dictation transcription, subtitles, rough-cut analysis and rendering, music loops, model/runtime downloads, LM Studio requests, TTS synthesis/playback, and PowerShell helpers.

This is the single most valuable architecture improvement because it eliminates duplicated process code and gives every long operation predictable recovery behavior.

### Phase 2: Make configuration transactional and patch-based

Replace `config:save(AppConfig)` with validated patch APIs. Possible designs include:

- `config:patch({ section, patch, expectedRevision })`; or
- feature-specific commands such as `config:updateAudio`, `config:updateRoughCut`, and `config:updateChatTts`.

Maintain a monotonically increasing config revision. The main process merges against its latest state and can reject or reconcile stale writes. Persist through an atomic serialized writer.

Create a migration pipeline where each schema version has a small, testable migration function. Preserve a backup before migration and recovery.

Use Electron `safeStorage` for the chat relay token. Persist only the encrypted token or a reference to it; avoid exposing the decrypted value broadly to renderer code.

### Phase 3: Make feature state authoritative in the main process

Define a common state-store contract:

```ts
interface FeatureStore<TState> {
  getSnapshot(): TState;
  subscribe(listener: (state: TState) => void): () => void;
}
```

IPC should expose a snapshot request plus sequenced events. Renderer hooks should combine them into one consistent view.

For recording specifically, use a session ID in every start, stop, audio, cancel, and error message. The main process should reject late acknowledgements from older sessions. This makes the state machine robust against microphone permission delays, renderer reloads, rapid user input, and process cancellation.

### Phase 4: Split large modules into explicit pipelines

`src/main/video/videoRoughCutGenerator.ts` is approximately 1,758 lines. Split it into modules such as:

- `mediaProbe` and audio extraction;
- Whisper transcription adapter;
- timestamp and word-map parsing;
- speech/silence detection;
- editorial candidate generation;
- budget and duplicate suppression;
- LM Studio selection and ordering;
- range normalization;
- ffmpeg rendering;
- EDL and transcript export.

Keep timing, parsing, ranking, and range algorithms as pure functions so they can be tested without Electron, ffmpeg, Whisper, or LM Studio.

Similarly divide `LmStudioSummarizer` into:

- an HTTP client with timeout/cancellation;
- prompt builders;
- response schemas and parsers;
- summary, rough-cut selection, bite extraction, and ordering use cases.

Split `registerIpc.ts` into feature routers. The bootstrap file should compose services and register routers rather than knowing every operation directly.

### Phase 5: Centralize renderer data access

Create hooks such as:

- `useConfigSection(section)`;
- `useFeatureJob(feature)`;
- `useDictationState()`;
- `useModels()`;
- `useRecordingLibrary(query)`.

These hooks should own snapshot loading, event subscription, cancellation, loading states, error normalization, and unmount safety. Pages should focus on presentation and user intent rather than repeated IPC orchestration.

Avoid reloading the entire settings window merely to switch tools. Keep navigation inside the existing React application so in-progress state and subscriptions remain stable.

### Phase 6: Add runtime schemas and a typed IPC contract

Define request and response schemas in the shared layer. Generate or infer TypeScript types from those schemas so compile-time and runtime contracts cannot drift.

Each IPC handler should:

1. validate the sender and payload;
2. call one application use case;
3. convert internal failures into a structured error;
4. avoid exposing arbitrary filesystem or process capabilities beyond the intended operation.

### Phase 7: Add tests and observability

The package currently contains build scripts but no automated test suite or lint script. Add focused tests before large refactors.

Highest-value unit tests:

- config merging, migration, malformed-file recovery, and concurrent patches;
- accelerator parsing for every UI-supported hotkey;
- stdout line buffering;
- recording state-machine transitions, cancellation, and late-message rejection;
- transcript filename uniqueness;
- SRT and timestamp parsing;
- silence and speech-range normalization;
- rough-cut budget, duplicate suppression, and range calculations;
- LM Studio response parsing;
- job timeout, cancellation, and terminal-state behavior;
- TTS worker failure and temporary-file cleanup.

Highest-value integration tests:

- preload-to-main IPC contract tests;
- fake child processes that succeed, fail, hang, emit split lines, or ignore termination;
- fake LM Studio and relay servers;
- config recovery after an interrupted write;
- renderer smoke tests for the major pages.

Add structured rotating logs containing:

- job and recording session IDs;
- state transitions;
- process category and exit code;
- operation duration;
- bounded stderr excerpts;
- retry and timeout events.

Do not log relay tokens, full transcript text, reference transcripts, or other sensitive message contents by default.

## Suggested implementation order

1. Fix push-to-talk parsing and stdout buffering.
2. Introduce atomic, serialized config persistence and patch-based updates.
3. Add the common `ProcessRunner` and `JobManager` with cancellation and timeouts.
4. Move dictation onto an explicit session-based state machine.
5. Add LM Studio and TTS request deadlines and cleanup guarantees.
6. Verify model/runtime integrity and prevent concurrent downloads.
7. Fix transcript filename allocation and the MKV picker mismatch.
8. Introduce snapshot-plus-subscription renderer hooks.
9. Split the rough-cut and LM Studio modules behind tested interfaces.
10. Add paginated recording search, structured logging, and encrypted secret storage.

## Verification status

The production TypeScript and Electron/Vite build completed successfully during the review. The repository does not currently provide automated unit or integration test scripts, so the behavioral findings above were established through static review and control-flow analysis rather than a complete executable test suite.
