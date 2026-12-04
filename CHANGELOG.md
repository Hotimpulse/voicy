# Changelog

## 0.3.0 — 2026-12-04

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
