# Changelog

## 0.3.4 — 2026-12-26

- Muting stops active dictation immediately. The floating microphone follows changes made in Settings.
- Generating thumbnail titles preserves newer edits and ignores superseded requests.
- Subtitle export transcribes every audio chunk from its beginning and uses FFmpeg's recorded split times.
- The transcript library supports Unicode filenames, opens a rename dialog and discards cancelled edits.
- Music Loop can extend short clips without exceeding the Windows command length limit.

See [v0.3.4 release notes](docs/releases/v0.3.4.md).

## 0.3.3 — 2026-12-15

- Standardized action buttons, icons, colors and focus states across workspaces. Aligned file pickers and fixed stretched thumbnail editing handles.
- Added Video → Character replacement using a pinned Openjutsu / MiniMax H3 workflow in local ComfyUI.
- Added full-video selection and the option to resume interrupted renders from completed clips.
- Added character/video selection, timed sections, 480p previews, retained source audio, generation provenance and job-scoped cancellation.
- Added verified resumable model setup on G:, pinned node dependencies, and H3 source monitoring in Models.
- Fixed the media UI test harness opening an Electron EPIPE dialog when its launcher closed the console pipe.

See [v0.3.3 release notes](docs/releases/v0.3.3.md).

## 0.3.2 — 2026-12-04

- Includes the local model management and creator workflows below, with the formatting fix and patched ws 8.23.1.
- Gives the Windows native paste-helper test enough time for its three bounded PowerShell processes on a cold CI runner.
- Preserves the v0.3.0/v0.3.1 preparation tags, whose release checks stopped publication.

See [v0.3.2 release notes](docs/releases/v0.3.2.md).

## 0.3.1 — 2026-12-04

Prepared patch version; the hosted native-helper test exceeded its default timeout and stopped publication.

- Scoped formatting checks to app/project sources by excluding bundled agent skills, fixing the clean-checkout release gate.
- Updated the WebSocket dependency to patched ws 8.23.1.
- Preserved the failed v0.3.0 preparation tag; no v0.3.0 app release was published.

See [v0.3.1 release notes](docs/releases/v0.3.1.md).

## 0.3.0 — 2026-12-04

Prepared feature version; the hosted formatting gate stopped publication. These features ship in v0.3.2.

- Grouped video and audio tools into shared workspaces that preserve drafts and active jobs.
- Added local NVIDIA face swapping with HyperSwap A/B/C and InSwapper FP16, three-second previews, reference-face
  selection, full video export, retained audio, cancellation, and model storage on G:.
- Added model repository checks, exact-revision downloads, checksum verification, pinning, repair, and rollback.
- Added Qwen3-TTS CustomVoice, reusable voice references and WAV export alongside F5-TTS.
- Added local sound effects with MMAudio, AudioGen and Stable Audio Open, resumable batches, and shared headless tools.
- Added media downloading with format selection, trimming, previews, channel/playlist handling, and history.
- Added shared ComfyUI image generation and generation provenance for Thumbnail Studio.
- Reworked dictation to save bounded audio segments and deliver one complete transcript after Stop, with recovery audio
  retained after failure or cancellation.
- Improved sidebar navigation, documentation, job visibility, Windows branding, and installer runtime reuse.
- Added release gates for package/tag consistency, tests, and installer/updater checksums; releases publish after all
  required update assets have uploaded.

See [the full release notes](docs/releases/v0.3.0.md) and [implementation progress](progress/2026-12-04-local-models-and-release.md).

## 0.2.0 — 2026-09-12

- Published the Windows 11 installer and GitHub Releases updater.
- Added the upper-right update action and Windows application icon.

The repository also contains a historical `v0.2.1` tag whose package version remained `0.2.0`; it was not a separate
published app version. Stable version checks now reject that mismatch.
