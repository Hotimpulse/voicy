# Local video face swapping

Open **Video → Face swap**. The integration uses [FaceFusion 3.9.2](https://github.com/facefusion/facefusion/tree/3.9.2)
with CUDA on an NVIDIA GPU. No subscription or API key is needed. Per-model licences still apply: the catalog identifies
HyperSwap as ResearchRAIL and InSwapper as non-commercial research.

## Setup

Install Git for Windows, FFmpeg/ffprobe and Windows curl. A working bootstrap Python is needed;
[uv](https://docs.astral.sh/uv/getting-started/installation/) supplies an isolated Python 3.12 environment when available.
Alternatively choose Python 3.12 in **Setup & storage**. **Install selected model** downloads the pinned engine, CUDA 12
dependencies and required detection/swap models, with upstream file verification and mirror retries.

Defaults:

- Model root: `G:\COMFY_MODELS`.
- Engine/environment: `G:\COMFY_MODELS\facefusion\3.9.2`.
- Video outputs: `G:\COMFY_MODELS\Outputs\voicy\face-swap`.
- Tool settings: `%APPDATA%\Voicy\face-swap.json`.

This environment is separate from ComfyUI and the audio environments. The CUDA status check executes convolution so it
also detects missing cuDNN engine DLLs. Rendering fails explicitly if CUDA initialization falls back.

## Preview and render

Choose a clear, single-person source portrait and a target video. Compare HyperSwap A/B/C and InSwapper FP16. Reference
tracking uses the face at the chosen start frame; index 0 is the largest face. Largest-face mode chooses per frame;
all-faces mode replaces every detected face. Missing reference faces produce an actionable error before rendering.

Preview renders up to three seconds from **Start time**. Full render uses the same settings; start at zero for the entire
video. Each output gets a unique MP4 and JSON sidecar. Audio is encoded as AAC; if input audio cannot be retained, the
export fails explicitly. The source files are preserved. **Cancel** terminates the owned process tree and removes that
render's partial output and temporary frames.

## Versions and validation

Use **Models** for source checks, immutable swap-weight updates and rollback. FaceFusion engine releases are tracked
separately because they can change the command interface. See [Model repositories](MODEL_REPOSITORIES.md).

Validation included HyperSwap and InSwapper CUDA previews and a full audio-bearing export using upstream public test
media on an RTX 3090. Automated checks cover request validation, worker errors, cancellation cleanup, navigation,
preserved drafts/jobs and responsive controls. Input portraits and videos remain local.
