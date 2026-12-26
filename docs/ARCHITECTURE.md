# Voicy architecture

Updated for v0.3.4. The [July architecture review](ARCHITECTURE_REVIEW_2026-07-18.md)
records historical findings; its proposed work is not a description of every current module.

## Process and ownership model

Voicy is an Electron desktop app. The React renderer owns presentation and drafts. The main process owns filesystem access,
configuration, credentials, background jobs and external processes. The typed preload is the renderer's interface to those
capabilities.

```mermaid
flowchart LR
  R[React workspaces] --> P[Typed preload]
  P --> I[Validated IPC handlers]
  I --> C[Config and local stores]
  I --> J[JobManager]
  J --> E[ProcessRunner]
  E --> W[Whisper and FFmpeg]
  E --> Y[Isolated Python workers]
  I --> L[LM Studio and shared ComfyUI]
  J --> S[Job snapshots and events]
  S --> R
```

`src/main/app/bootstrap.ts` is the composition root. Feature modules register their own IPC handlers for downloading,
sound effects, face swapping and model repositories; `registerIpc.ts` still hosts the other features. Main-process
credentials are encrypted with Electron `safeStorage`; renderer status reports whether a secret is configured.

## Module interfaces

| Module                                             | Interface and responsibility                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `config/ConfigStore`                               | Validated section patches, migration/recovery, serialized temporary-file/rename persistence.                    |
| `dictation/DictationController`                    | Session-scoped recording, Stop/finalization, cancellation and one final text delivery.                          |
| `recordings/DictationAudioStore`                   | Durable acknowledged PCM chunks, bounded WAV segments and retained recovery audio.                              |
| `models/ModelManager`                              | Whisper file status/integrity and the path selected by model version management.                                |
| `models/ModelRepositoryService`                    | List, check, update and rollback; runs the standard-library Python repository manager.                          |
| `faceSwap/FaceSwapService`                         | Isolated FaceFusion installation, model status, preview/render jobs and partial-output cleanup.                 |
| `characterReplacement/CharacterReplacementService` | Local ComfyUI readiness/setup, bounded video sections, pinned Openjutsu H3 jobs and owned-output verification.  |
| `soundEffects/SoundEffectsService`                 | Per-model environments, downloads, single/batch generation and structured worker events.                        |
| `chatTts/ChatTtsController`                        | Authenticated relay queue, F5/Qwen worker lifetime, saved-voice inputs and WAV synthesis/export.                |
| `downloader/MediaDownloader`                       | Runtime discovery, link inspection, format selection, previews/trims, history and owned server cleanup.         |
| `thumbnails`                                       | SQL.js project/secret persistence, image composition inputs, shared ComfyUI and optional remote image requests. |
| `jobs/JobManager`                                  | Queryable job snapshots, progress, cancellation controllers and terminal states.                                |
| `jobs/ProcessRunner`                               | Child-process execution, bounded diagnostics, optional deadlines, cancellation and Windows tree termination.    |

This is a mixed implementation: long operations increasingly use the shared job/process modules, while some older feature
process helpers and the persistent speech worker retain dedicated lifecycles. The rough-cut pipeline remains a large module;
its split proposed by the historical review is still future work.

## Workspace routing

`shared/model/navigation.ts` defines the sidebar and resolves hashes. Top-level workspaces are Dictation, Summaries, Video,
Audio, Thumbnail, Downloader, Models and Documentation. Video/Audio tool routes are nested, while their former standalone
hashes resolve to the matching domain. `MediaWorkspace` lazily mounts a tool after its first visit and preserves it when hidden;
hidden media players pause. The application preserves visited workspaces in the same way.

Documentation topics/sections use `#docs/topic/section`. `pages/docs/guides.ts` supplies searchable articles and links back
to the relevant tools. `useJobs` subscribes before merging the main-process snapshot so an arriving progress event is retained.

## Dictation pipeline

The current user flow is [stop-to-deliver dictation](STOP_TO_DELIVER_DICTATION.md). The renderer records small PCM chunks;
the main process acknowledges durable writes into bounded WAV segments. Stop flushes pending capture before finalization.
Whisper processes every saved segment, the main process assembles the complete transcript, saves history and performs one
clipboard/final-paste attempt. Session IDs reject late callbacks and duplicate finalization. Cancellation or failures retain
the audio location for recovery. Legacy streaming modules/settings remain in the codebase but do not bypass the final pass.

Mute closes the active session to new audio immediately, before configuration persistence. Normal Stop still accepts
the recorder's final buffered samples. Changes to mute and activation mode reach both windows through `dictation:controls`.

## Model versions and activation

`resources/model-repositories.json` is the supported source catalog; Whisper entries are derived from the app's model list.
The standard-library `model_repository_cli.py` discovers existing caches and compares exact upstream revisions and selected
file fingerprints. The manager serializes UI mutations and preserves per-source failures/check timestamps.

```mermaid
flowchart LR
  K[Check original source] --> V[Display immutable revision]
  V --> D[Download or reuse snapshot files]
  D --> H[Verify size and upstream digest]
  H --> A[Atomically select completed snapshot]
  A --> N[Next idle worker or new job]
  A --> B[Retain previous selection for rollback]
```

SHA-256 verifies large Hub files; Git blob digests verify ordinary repository files. A cancelled download can leave resumable
partial files on the model drive, but cannot select an incomplete snapshot. The final manifest write is the activation point;
a cancellation racing that completed write can leave the new selection active. Rollback switches to a retained complete
version without downloading. Missing/corrupt selections produce an error rather than choosing an unrelated cache.

`model_versions.py` resolves selected paths for Qwen, F5/Vocos, audio generation and FaceFusion. The TypeScript selection
helper supplies Whisper paths and includes selected speech paths in the persistent worker key. In-flight speech finishes
before an idle worker adopts a changed selection. The updater does not download repository executables; RMBG source-code
revisions and FaceFusion engine upgrades remain monitored compatibility updates. Shared ComfyUI and LM Studio own their
external model installations. See [model repositories](MODEL_REPOSITORIES.md).

## Local media engines

FaceFusion is pinned to 3.9.2 and an exact source commit. Its virtual environment and CUDA dependencies are separate from
ComfyUI and the audio environments. The status probe executes CUDA convolution, including Windows cuDNN DLL discovery.
Each render owns its temporary/job directory and unique MP4/JSON output; audio-preservation failures are errors.

Sound effects runs one model process per job, with separate Python environments for incompatible Torch requirements.
The CLI and desktop share catalog, generation and readiness checks. A watchdog observes GPU/memory health. The main
checkpoint selection honors Models; auxiliary encoders/vocoders keep their existing cache management. MMAudio never uses
a stale derived BF16 main checkpoint from another selected snapshot.

Thumbnail generation submits to the shared ComfyUI loopback endpoint and does not stop that external engine. Generated
layers and PNG metadata record their actual model and prompt. The downloader owns its preview resources and persistent
history. Network use and optional access requirements are described in the feature guides.

Character replacement uses a pinned Openjutsu API graph and the same loopback ComfyUI engine. The main process trims the
requested section with FFmpeg, supplies silence for soundless clips, streams local uploads and submits one uniquely named
H3 job. It validates output ownership before saving an MP4 and a settings/model-revision sidecar. Unconfirmed jobs leave a
pending receipt for recovery. Cancellation deletes only the owned queue item and uses ComfyUI 0.46's guarded `prompt_id`
interrupt; the app never issues a global interrupt or stops the shared engine.

The setup worker installs exact node revisions on G: and exposes them through junctions in the existing ComfyUI installation.
CUDA/Torch versions are constrained while adding dependencies. Model files are downloaded into resumable chunks, checked
against pinned upstream size/SHA-256 and replaced only after verification. The setup manifest records verified files and
timestamps. Models monitors these external ComfyUI source revisions; workflow compatibility remains pinned.

H3 generation is bounded to sequential clips of at most six seconds. FFmpeg resizes inputs before decoding, aligns each
render to source timing, then joins clips and restores the continuous original soundtrack. Completed clips and run manifests
survive errors. Prompt-scoped WebSocket events supply stage progress; a durable run snapshot supplies percentages, elapsed
time, estimated remaining time and errors across Refresh/restart. Windows ComfyUI launches run inside a committed-memory
Job Object with an independent RAM/commit watchdog. The 2 GiB OS protection target has a 2 GiB early-stop margin; other
programs can still consume system RAM. See [character replacement](CHARACTER_REPLACEMENT.md).

## Storage

| Location                                               | Contents                                                                          |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| `%APPDATA%\Voicy\config.json`                          | General settings and schema version.                                              |
| `%APPDATA%\Voicy\recordings`                           | Transcripts/summaries and retained failed/cancelled dictation audio.              |
| `%APPDATA%\Voicy\model-repositories.json`              | Source-check history, active paths/digests and the previous selections.           |
| `%APPDATA%\Voicy\face-swap.json`, `sound-effects.json` | Per-tool model/output settings.                                                   |
| `%APPDATA%\Voicy\thumbnail-session.sqlite`             | Thumbnail projects and encrypted thumbnail credentials.                           |
| `%APPDATA%\Voicy\chat-tts-relay-token.bin`             | OS-encrypted relay credential.                                                    |
| `G:\COMFY_MODELS\voicy-models`                         | New managed immutable model snapshots.                                            |
| `G:\COMFY_MODELS\facefusion`                           | Isolated FaceFusion code/environment, default weights and render temporary files. |
| `G:\COMFY_MODELS\models\audio`                         | Default sound-effects environments, caches and manifests.                         |
| `G:\COMFY_MODELS\Outputs\voicy`                        | Default local image and face-swap outputs.                                        |

Existing Whisper/Hugging Face caches remain discoverable in their original locations. Installer files and source bundles
contain the app, catalogs and worker scripts; large weights, credentials, generated media and local Python environments
are separate. Repository `tmp`, `debug`, environments and build outputs are ignored by Git and formatting.

## Release delivery and verification

The package and lockfile versions, `v<version>` tag, and versioned Markdown notes must match. Local and Actions checks
cover formatting, Vitest, standard-library Python tests and a Windows build. `verify-release.cjs` checks the installer,
blockmap and `latest.yml`, including installer size and SHA-512. Actions uploads all assets to a draft before marking it
stable/latest. Electron Updater discovers that metadata; the user invokes download/install from the top bar. See
[Releasing](RELEASING.md) and [the v0.3.2 progress report](../progress/2026-12-04-local-models-and-release.md).
