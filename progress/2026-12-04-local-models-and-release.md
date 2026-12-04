# v0.3.2 implementation and release progress

Date: 2026-12-04 (Europe/Moscow). This report records the local creator/model work and the accumulated changes released
since the public v0.2.0. The source of truth for current structure is [Architecture](../docs/ARCHITECTURE.md).

## Completed functionality

- [x] Group Video (Face swap, Rough cut, Subtitles) and Audio (Music loop, Sound effects, Chat TTS), preserve visited
      drafts/jobs and legacy links, and pause hidden media players.
- [x] Integrate pinned FaceFusion with isolated CUDA setup, HyperSwap/InSwapper choices, reference selection, preview,
      full video/audio export, cancellation and per-render cleanup. Model storage uses `G:\COMFY_MODELS`.
- [x] Add Models source inventory/checks, exact revisions, upstream checksums, atomic activation, pin/repair and rollback.
      Existing caches are detected; new snapshots use `G:\COMFY_MODELS\voicy-models`.
- [x] Connect selections to Qwen, F5/Vocos, Whisper, audio generation and face-swap loading. In-flight speech finishes
      before the next idle worker adopts a changed snapshot.
- [x] Track FaceFusion/RMBG changes as compatibility notices; preserve external ComfyUI/LM Studio management and separate
      audio dependency/runtime workflows.
- [x] Include Qwen CustomVoice, saved voice references/WAV export, local sound effects/batches, downloader/history,
      ComfyUI generation/provenance, navigation/docs and Windows branding accumulated in the working tree.
- [x] Include durable stop-to-deliver dictation and recovery audio. The old streaming design remains historical.

## Validation completed

- [x] 148 Vitest tests passed; one optional external-media integration test skipped by default.
- [x] 16 standard-library Python tests passed, including repository activation/rollback and sound-effects readiness.
- [x] TypeScript/Electron build passed and worker scripts compiled.
- [x] Models renderer checks passed at 1500/1100/840 window widths, covering checks, fixed revisions, updates, rollback,
      cancellation, errors, search and filtering.
- [x] Media workspace checks passed at 1600/1100/840 window widths, covering legacy routes, draft/job preservation,
      responsive model cards, preview results, cancellation and CUDA errors.
- [x] Sound effects renderer checks passed at 1600/1100/760 window widths.
- [x] RTX 3090: HyperSwap and InSwapper previews, a nonzero-start audio preview and a full audio-bearing video export.
- [x] A real Vocos snapshot downloaded/verified/loaded through an isolated selection. Qwen generated speech using selected
      local files with networking disabled. Temporary verification snapshots were removed after use.
- [x] Source checks found the installed Qwen CustomVoice repository current at `0c0e3051f131929182e2c023b9537f8b1c68adfe`.
      This is a dated observation, not a promise about future source updates or other Qwen families.

## Release preparation

- [x] Select v0.3.2 and synchronize package/lockfile versions. The historical v0.2.1 tag still declared package 0.2.0;
      version checks now reject that mismatch.
- [x] Update README, feature guides, current architecture, historical-audit follow-through, changelog and versioned notes.
- [x] Ignore temporary media, Electron test profiles, debug outputs and local environments for public source publication.
- [x] Gate releases on formatting, application/Python tests, build, and installer/updater version/size/SHA-512 verification.
- [x] Stage release assets in a draft before publishing stable/latest; refuse to overwrite live assets on a workflow rerun.
- [x] Publish through the matching `v0.3.2` tag and `.github/workflows/release.yml`; the published release and workflow run
      are the authoritative delivery records, rather than a checked-in copy of a local installer.

## Public delivery

- Stable/latest: [Voicy v0.3.2](https://github.com/Hotimpulse/voicy/releases/tag/v0.3.2), published 2026-12-04 at 12:41 Moscow time.
- Source: [45946d1](https://github.com/Hotimpulse/voicy/commit/45946d13b312359b9906ce7f05296202c271890f).
- [Release workflow](https://github.com/Hotimpulse/voicy/actions/runs/47308295517): both Windows build and publication succeeded.
  Formatting, 148 application tests, 16 Python tests, TypeScript/Electron build and installer/updater verification passed
  on the clean hosted checkout. One optional external-media test remains skipped by default.
- Published assets: `Voicy-0.3.2-Setup.exe` (124,153,759 bytes), its blockmap (130,608 bytes), and `latest.yml` (339 bytes).
- Downloaded all three public assets after publication. The release validator confirmed version, installer size and
  updater SHA-512; all three SHA-256 values matched GitHub's published asset digests.
  Installer SHA-256: `07f45c784e0dc7188b9a73c239fbbc96341ac496eb616ce1503eaf1cb01aec83`.

## Follow-up constraints

- GPU/model inference remains a local hardware check; hosted CI runs deterministic module tests without model weights.
- Models tracks supported repositories/variants, rather than discovering new families automatically. Auxiliary audio
  encoders, package upgrades and externally managed ComfyUI/LM Studio models retain separate update workflows.
- Older process helpers and the rough-cut monolith still have refactoring opportunities from the historical review.
- Windows packages remain unsigned. Local weights, credentials, recordings and generated media are excluded from Git.

## Hosted build follow-through

The [v0.3.0 preparation run](https://github.com/Hotimpulse/voicy/actions/runs/47306238005) stopped at formatting because the clean checkout included bundled agent skills that the local linked directory skipped. No app release was published. Bundled skills are now excluded from project formatting.

The [v0.3.1 preparation run](https://github.com/Hotimpulse/voicy/actions/runs/47307729276) passed formatting and 147 application tests, but the native Windows helper test hit Vitest's default five-second limit. Its three PowerShell processes each have a ten-second timeout. The test now has a scoped 35-second limit; all assertions and subprocess limits remain enabled. v0.3.2 retains the feature work and preserves both preparation tags.

The final production dependency audit identified the ws automatic-pong memory exhaustion advisory. The shipped dependency
was updated to compatible ws 8.23.1 before publication.
The production-only npm audit then reported zero vulnerabilities. The full audit still reports development-toolchain
findings; no forced breaking dependency downgrade was applied as part of this release.
