# Sound effects

The desktop tool now lives in **Audio → Sound effects**. **Models** can check the original repositories and pin/update/repair
or roll back the main MMAudio, AudioGen and Stable Audio Open checkpoints. Existing auxiliary encoders/vocoders and
per-model Python environments keep the setup described below. A selected MMAudio checkpoint uses a matching snapshot;
derived BF16 files from an older selection are not reused for new main weights. See [Model repositories](MODEL_REPOSITORIES.md).

Voicy's **Sound effects** tool generates sound effects locally from a text prompt with one of three open models, either
one prompt at a time in the window or a whole sound list in a batch. The window and the command line use the same engine:
`resources/sound_effects_cli.py` (standard-library Python) starts `resources/sound_effects_worker.py` inside the chosen
model's own Python environment.

| Model                                                       | Output          | Length                  | Negative prompt | VRAM       | Runtime                                                           | Licence (as stated by the model page)                                                                                                               |
| ----------------------------------------------------------- | --------------- | ----------------------- | --------------- | ---------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| MMAudio large 44k v2 (`hkchengrex/MMAudio`)                 | 44.1 kHz mono   | 1-12 s (trained on 8 s) | yes             | about 6 GB | torch 2.5.1 + CUDA 12.1, bfloat16                                 | code MIT; weights CC-BY-NC 4.0; text encoder `apple/DFN5B-CLIP-ViT-H-14-384` Apple AMLR licence; vocoder `nvidia/bigvgan_v2_44khz_128band_512x` MIT |
| AudioGen medium (`facebook/audiogen-medium`)                | 16 kHz mono     | 1-10 s                  | no              | about 8 GB | torch 2.1.0 + CUDA 12.1 (audiocraft 1.3.0 pins it), fp16 on CUDA  | weights CC-BY-NC 4.0; audiocraft MIT; text encoder `t5-large` Apache 2.0 (AudioGen medium conditions on t5-large)                                   |
| Stable Audio Open 1.0 (`stabilityai/stable-audio-open-1.0`) | 44.1 kHz stereo | 1-47 s                  | yes             | about 8 GB | torch 2.5.1 + CUDA 12.1, float16, diffusers `StableAudioPipeline` | Stability AI Community License                                                                                                                      |

**Licences matter for what you make.** CC-BY-NC 4.0 is a non-commercial licence; the Stability AI Community License has
its own conditions for commercial use. Sounds made with these models may not be usable in a product you sell. Every
generated file has a sidecar JSON with the model, version, licence and source so that the decision can be made later. This
page states the licences; it is not legal advice.

## Folders

- **Models root** (default `G:\COMFY_MODELS\models\audio` when that folder's drive exists, otherwise
  `%APPDATA%\Voicy\sound-effects-models`; change it on the page or with `--root` / `VOICY_SFX_ROOT`):
  - `envs\<model>\` - one Python virtual environment per model (MMAudio and AudioGen need different torch versions);
  - `<model>\hf\` - that model's Hugging Face cache (`HF_HOME`), `<model>\torch\` - `TORCH_HOME`;
  - `mmaudio\code\` - MMAudio's official code at the pinned commit; `mmaudio\weights\`, `mmaudio\ext_weights\`;
  - `pip-cache\`, `tmp\` - so nothing large goes to `C:`;
  - `MANIFEST.md` - every downloaded model file: model, path, source URL, bytes, sha256.
- **Output folder** (default `Music\Voicy Sound Effects`): `<model>\<name>_<time>__v<n>.wav` + `.json` for single
  prompts; `<model>\<sound id>\<sound id>__v<n>.wav` + `.json` for batches.

## Install a model

On the page choose the model and press **Install**. Voicy creates `envs\<model>` with the Python configured for Chat TTS
(or `python` on PATH), installs `resources\sound-effects-<model>-requirements.txt`, checks the environment, then downloads
the weights with progress and records them in `MANIFEST.md`. From a terminal:

```powershell
python resources\sound_effects_cli.py install --model mmaudio --python C:\Path\To\Python311\python.exe
python resources\sound_effects_cli.py download --model mmaudio
python resources\sound_effects_cli.py status
```

Status checks every required checkpoint, encoder and vocoder file in the cache used by generation. An old download
marker alone does not make a model ready. Missing or truncated files show **Needs download** with the affected file.
Press **Download** to complete the cache, or **Repair download** on a ready model to recheck it. Existing environments
and intact cached files are reused; damaged cached files are downloaded again. **Refresh status** checks the files again
after a download or a manual cache change.

Generation stays offline. If a required file is missing, Voicy stops before loading the GPU and explains which download
needs repair instead of failing inside the model loader.

### Stable Audio Open is gated

Hugging Face only serves `stabilityai/stable-audio-open-1.0` to an account with the required model access. The existing sound
engine uses your own Hugging Face login as described below; the Models updater can use the read token stored with the
Thumbnail credentials. Voicy does not accept model terms or sign in for you. To unlock the existing engine yourself:

1. Sign in at <https://huggingface.co>, open <https://huggingface.co/stabilityai/stable-audio-open-1.0>, read and accept
   the licence.
2. Create a read token at <https://huggingface.co/settings/tokens>.
3. In a terminal:
   ```powershell
   set HF_HOME=G:\COMFY_MODELS\models\audio\stable-audio-open\hf
   G:\COMFY_MODELS\models\audio\envs\stable-audio-open\Scripts\huggingface-cli.exe login
   ```
4. Press **Install** (or run `download --model stable-audio-open`) again.

Until then the page shows "Gated: needs your Hugging Face access" and generation stops with that explanation.

## Generate one sound

Choose the model, write the prompt (and a negative prompt where supported), the seconds, a seed (empty = random),
variations (1-8) and WAV (24-bit) or FLAC, then **Generate**. Progress shows in the side panel; **Cancel** kills the model
process, which frees the GPU. The files play in the panel and **Show in folder** opens them.

```powershell
python resources\sound_effects_cli.py generate --model audiogen --prompt "wooden door creaks open" --duration 2 --variations 2 --out D:\sfx
```

The sidecar JSON holds: `tool`, `soundId`, `variation`, `model`, `modelTitle`, `modelVersion`, `source`, `code`,
`licence`, `licenceUrl`, `prompt`, `negativePrompt`, `seed`, `requestedSeconds`, `durationSeconds`, `sampleRate`,
`channels`, `format`, `peakBeforeClip`, `allFinite`, `parameters` (steps, guidance, precision), `device`, `torch`, `cuda`,
`createdAt`, `elapsedSeconds`, `listenedBy` (always `null`: generation never means somebody listened).

## Batch from a sound list

A sound list is JSON: `{ "sounds": [ { "id": "survival.fire.loop", "category": "survival", "durationSeconds": 12,
"generateSeconds": 10, "loop": true, "variations": 2, "priority": "P1", "negativePrompt": "music, speech",
"prompts": { "default": "...", "mmaudio": "...", "audiogen": "...", "stableAudioOpen": "..." } } ] }`.
Rows without an `id` are skipped. The prompt is chosen per model family, falling back to `default`.

```powershell
python resources\sound_effects_cli.py batch --list sound-list.json --model mmaudio,audiogen --out D:\sfx --priority P1 --max-clips 6
```

Batches are **resumable**: a clip whose audio and sidecar both exist is skipped, so run the same command again after a
cancel, a crash or `--max-clips`. `--ids`, `--priority` and `--category` narrow the list; `--variations` overrides the
per-row count.

## GPU safety

Before a run the engine logs the GPU readings and the processes on the GPU and waits (`--wait-ready` seconds; it never
closes other programs) until other programs use less than 4 GB of VRAM, the core is below 60 C and 16 GB of RAM is free.
During the run a watchdog stops the worker on: a new Windows `nvlddmkm` event 153 (GPU timeout / driver reset), a CUDA
error, core temperature above 83 C, VRAM above 16 GB, or free RAM below 10 GB. Thresholds: `--max-start-vram-gb`,
`--max-start-temp`, `--min-start-ram-gb`, `--max-vram-gb`, `--max-temp`, `--min-free-ram-gb`; `--no-preflight` and
`--no-watchdog` turn them off. One model is loaded per process, and the process exits after its clips.

Exit codes: 0 ok, 1 error, 2 bad arguments, 5 stopped by the watchdog, 6 gated model, 7 not installed, 8 GPU not ready.
