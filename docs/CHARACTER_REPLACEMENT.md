# Local character replacement

Local v0.3.3 adds **Video → Character replacement**, based on
[Openjutsu](https://github.com/D3voz/openjutsu) commit `7fe118bb5a61fcfac0148e1bfea3dd29884dbf26`.
It uses MiniMax H3 Ref2VA INT8, a Qwen3-VL H3 encoder, Qwen3-VL visual descriptions, SAM 3.1 tracking and DMAD acceleration.
The app and ComfyUI run locally; generation does not call a hosted AI API.

## Setup

1. Open Video → Character replacement → Models and folders. The default existing installation is
   `%USERPROFILE%\Desktop\comfy_ui_video\ComfyUI`, with its `.venv\Scripts\python.exe`.
2. Keep the shared model folder at `G:\COMFY_MODELS\models\ComfyUI`, or choose an existing model directory.
3. Use **Install / repair dependencies**. This verifies existing files, resumes missing weights, installs exact node revisions
   and adds their Python dependencies while preserving the existing Torch/CUDA versions.
4. Use **Start protected ComfyUI**. Stop an independently started instance through its existing controls first.
   ComfyUI 0.46 or newer is required for safe cancellation in the shared queue.

The seven catalog files occupy approximately 47 GiB in total; an existing Qwen visual describer is reused after verification.
Downloads and assembled staging files need additional free disk space. The target local setup is RTX 3090 24 GB with 64 GB
system RAM. Start at 480p; real generation speed depends on duration, resolution, source content and competing GPU workloads.

The source/checksum catalog is `resources/character-replacement-models.json`. The verification manifest is
`<model folder>\voicy-character-replacement.json`. Source revisions appear in Models as monitored ComfyUI dependencies;
the compatible workflow and node revisions are updated together rather than silently changing executable node code.

Advanced command-line setup uses the existing ComfyUI Python:

```powershell
python resources/character_replacement_setup.py install --models G:\COMFY_MODELS\models\ComfyUI --comfy C:\path\to\ComfyUI
```

`VOICY_H3_DOWNLOAD_WORKERS` controls parallel transfer connections (1–16, default 6).
The optional `VOICY_H3_DOWNLOAD_ENDPOINT=https://hf-mirror.com` uses a public download mirror. No credentials are sent to it;
the exact size and SHA-256 from the original source remain mandatory before a mirrored weight is activated.

## Generate

Choose a picture showing the intended character/outfit and a driving video with one clearly visible main person. Set the
start time and duration (2.5–3600 seconds). Selecting a new video starts at zero and selects its full length (up to 60 minutes).
**Use full video** restores that selection after editing the section; saved render drafts retain their original selection.
**Preview 3 seconds** uses 480p; **Generate video** renders the selected section at
480p, 576p or 736p. The workflow targets the main person, rather than offering multi-person assignment in this integration.

The exported MP4 keeps the source section's soundtrack. **Match speaking / singing to the source audio** is on by default:
H3 hears the synchronized source audio and is prompted to follow its vocals. Turning it off mutes H3 and explicitly asks
for no speech or singing, even though final export still keeps the soundtrack. Lip accuracy remains model dependent.
Hat coverage can be included in the replacement mask.

## Memory protection and batches

Long selections run as independent, sequential clips of at most six seconds; a 60-second selection produces ten clips.
Clip boundaries are redistributed to avoid a tail shorter than H3's 2.5-second minimum. FFmpeg resizes each source clip
before ComfyUI decodes it, then joins the saved outputs with video stream copy and restores one continuous source soundtrack.
Independent clips can have visible continuity differences at their boundaries. Each completed clip and a batch manifest remain
available if a later clip fails. **Resume render** uses the saved request and verifies the completed clips before continuing.
It reconnects to an existing queued/running prompt, imports an output that finished after monitoring stopped (including a
saved engine output after ComfyUI restarts), or renders only missing clips after confirming the old prompt failed or left
the queue. If all clips are saved, it retries only the final join. Recovery of finished local outputs does not require the
GPU engine to be running. An unconfirmed submission is kept for inspection rather than automatically duplicated.

On Windows, the launcher enrolls itself in a Job Object before spawning ComfyUI, so Python/venv descendants inherit the
committed-memory cap. The budget is the smallest of 75% of physical RAM, available physical RAM minus 4 GiB, and available
commit minus 4 GiB. Node caches, pinned host memory and asynchronous offload are disabled. Direct disk streaming is disabled
for the USB model drive; ordinary RAM caching remains within the protected process budget. No unguarded
ComfyUI instance is accepted for generation. A separate supervisor checks physical/commit headroom every 100 ms and stops
only its owned process tree when headroom reaches 4 GiB. This targets a 2 GiB OS reserve with an additional 2 GiB reaction
margin; it cannot reserve RAM against other programs or guarantee that Windows never runs out of memory.

The progress card shows measured current-stage percentages from prompt-scoped ComfyUI WebSocket events, an estimated
overall percentage, elapsed time, saved clip count/duration and approximate remaining time after the first clip completes.
Time estimates include model loading and can vary between clips. Failures survive Refresh and app restart. The guard saves
exit codes and a separate engine log under the model drive's `temp` folder; use **Show crash log**. Previous interrupted H3
runs can expose their completed checkpoint clips when opening the updated app. A pending prompt is checked before resubmission.
A delayed guard heartbeat blocks new submissions while existing submitted jobs continue to be monitored; an explicit
guard shutdown still stops monitoring with the saved diagnostic.

Results default to `G:\COMFY_MODELS\Outputs\voicy\character-replacement`. A JSON sidecar records the request, actual input
duration, prompt ID, workflow commit and pinned model revisions. The original ComfyUI output and generation checkpoints
remain available for inspection; the Voicy copy has a `-voicy.mp4` suffix. Generated identity, hands and occlusions can vary.

Switching tabs preserves the draft and job. Cancel targets this prompt only. If submission or output confirmation fails,
check ComfyUI and any `*-pending.json` receipt before retrying. Uploaded inputs and engine checkpoints may remain on G:.

## Verification

- `npm test` and `python -m unittest discover -s resources -p "test_*.py"`
- `npm run build`
- `node node_modules/electron/cli.js scripts/verify-media-workspaces-ui.cjs` (results in `tmp/face-swap-check/ui.log`)
- Set `VOICY_CHARACTER_LIVE=1` to check against the live local ComfyUI registry.
- A separate real render requires all weights verified, `VOICY_CHARACTER_RENDER=1`, `VOICY_CHARACTER_PICTURE` and
  `VOICY_CHARACTER_VIDEO`, then run `npx vitest run src/main/characterReplacement/characterReplacement.live.test.ts`.

The upstream MIT notice is retained in `resources/openjutsu/LICENSE` and included in the app's resources.
