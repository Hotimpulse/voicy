"""Voicy sound effects worker. Runs INSIDE one model's virtual environment (started by sound_effects_cli.py).

  python sound_effects_worker.py check    --model ID
  python sound_effects_worker.py download --model ID
  python sound_effects_worker.py generate --jobs JOBS.json

Prints `VOICY_JSON:` lines. Loads ONE model once per process, makes every clip in the jobs file that is not finished yet
(audio + sidecar JSON present = finished), writes each file atomically, exits (which frees the GPU memory).
"""
import argparse
import datetime
import glob
import hashlib
import json
from model_versions import model_path
import os
import sys
import threading
import time
import traceback

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL_VERSION = "voicy-sound-effects 1"


def send(payload):
    print("VOICY_JSON:" + json.dumps(payload, ensure_ascii=False), flush=True)


def utc_now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def catalog():
    with open(os.path.join(HERE, "sound-effects-models.json"), "r", encoding="utf-8") as handle:
        return {m["id"]: m for m in json.load(handle)["models"]}


def root_dir():
    return os.environ.get("VOICY_SFX_ROOT") or os.getcwd()


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(8 * 1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


class CudaFailure(Exception):
    pass


# ------------------------------------------------------------------ check

def command_check(model_id):
    import torch

    info = {"python": sys.version.split()[0], "torch": torch.__version__, "cuda": torch.version.cuda,
            "cudaAvailable": torch.cuda.is_available(),
            "device": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu"}
    if model_id == "mmaudio":
        sys.path.insert(0, os.path.join(root_dir(), "mmaudio", "code"))
        import mmaudio.eval_utils  # noqa: F401
        import open_clip
        info["open_clip"] = open_clip.__version__
    elif model_id == "audiogen":
        import audiocraft
        from audiocraft.models import AudioGen  # noqa: F401
        info["audiocraft"] = audiocraft.__version__
    elif model_id == "stable-audio-open":
        import diffusers
        from diffusers import StableAudioPipeline  # noqa: F401
        info["diffusers"] = diffusers.__version__
    import soundfile
    info["soundfile"] = soundfile.__version__
    send({"type": "result", "check": info})


# ------------------------------------------------------------------ download (Hugging Face files)

def watch_incomplete(folder, label, stop):
    last = -1
    while not stop.wait(2):
        sizes = [os.path.getsize(p) for p in glob.glob(os.path.join(folder, "**", "*.incomplete"), recursive=True)]
        if sizes and sum(sizes) != last:
            last = sum(sizes)
            send({"type": "progress", "stage": "download", "file": label, "bytes": last,
                  "message": "Downloading %s %.0f MB" % (label, last / 1e6)})


def command_download(model_id):
    from huggingface_hub import hf_hub_download, try_to_load_from_cache
    from sound_effects_cli import missing_model_files
    try:
        from huggingface_hub.errors import GatedRepoError, RepositoryNotFoundError
    except ImportError:  # older huggingface_hub
        from huggingface_hub.utils import GatedRepoError, RepositoryNotFoundError

    model = catalog()[model_id]
    root = root_dir()
    hub_cache = os.path.join(os.environ["HF_HOME"], "hub")
    missing = set(missing_model_files(root, model))
    rows = []
    for group in model.get("hubFiles", []):
        for filename in group["files"]:
            label = "%s/%s" % (group["repo"], filename)
            stop = threading.Event()
            watcher = threading.Thread(target=watch_incomplete, args=(hub_cache, label, stop), daemon=True)
            watcher.start()
            try:
                cached = try_to_load_from_cache(group["repo"], filename, cache_dir=hub_cache, revision="main")
                # The hub otherwise trusts a truncated cached file. Resume absent files, but replace damaged ones.
                damaged = label in missing and isinstance(cached, str) and os.path.isfile(cached)
                path = hf_hub_download(repo_id=group["repo"], filename=filename, revision="main",
                                       cache_dir=hub_cache, force_download=damaged)
            except GatedRepoError:
                send({"type": "error", "code": "gated",
                      "error": "%s is a gated Hugging Face repository. The owner must sign in at huggingface.co, accept the "
                               "licence on https://huggingface.co/%s and log in on this PC (huggingface-cli login with "
                               "HF_HOME=%s), or copy the files into the cache himself. Voicy never signs in for you."
                               % (group["repo"], group["repo"], os.environ["HF_HOME"])})
                sys.exit(6)
            except RepositoryNotFoundError as error:
                if group["repo"].startswith("stabilityai/"):
                    send({"type": "error", "code": "gated", "error": "Hugging Face refused %s without a login (gated): %s" % (group["repo"], error)})
                    sys.exit(6)
                raise
            finally:
                stop.set()
            real = os.path.realpath(path)
            revision = path.replace("\\", "/").split("/snapshots/")[1].split("/")[0] if "/snapshots/" in path.replace("\\", "/") else ""
            rows.append({"path": os.path.relpath(real, root), "url": "https://huggingface.co/%s/resolve/%s/%s" % (group["repo"], revision or "main", filename),
                         "bytes": os.path.getsize(real), "sha256": sha256(real), "revision": revision})
            send({"type": "progress", "stage": "download", "file": label, "percent": 100, "message": "Downloaded %s" % label})
    send({"type": "result", "files": rows})


# ------------------------------------------------------------------ backends

def low_ram_torch_load(torch):
    """Context: torch.load memory-maps checkpoint files instead of copying them into RAM (the 4 GB MMAudio weights and the
    3.9 GB CLIP text encoder otherwise push free RAM under the watchdog limit while loading). Falls back per file."""
    original = torch.load

    def patched(f, *args, **kwargs):
        if isinstance(f, (str, os.PathLike)) and "mmap" not in kwargs:
            try:
                return original(f, *args, mmap=True, **kwargs)
            except Exception:
                pass
        return original(f, *args, **kwargs)

    class Scope:
        def __enter__(self):
            torch.load = patched

        def __exit__(self, *exc):
            torch.load = original
            import gc
            gc.collect()
            return False

    return Scope()


class MMAudioBackend:
    def __init__(self, job):
        import torch

        sys.path.insert(0, os.path.join(root_dir(), "mmaudio", "code"))
        from mmaudio.eval_utils import all_model_cfg, generate
        from mmaudio.model.flow_matching import FlowMatching
        from mmaudio.model.networks import get_my_mmaudio
        from mmaudio.model.utils.features_utils import FeaturesUtils

        self.torch = torch
        self.generate_fn = generate
        self.FlowMatching = FlowMatching
        root = os.path.join(root_dir(), "mmaudio")
        self.cfg = all_model_cfg["large_44k_v2"]
        self.device = "cuda"
        self.dtype = torch.float32 if job.get("precision") == "fp32" else torch.bfloat16
        self.precision = "fp32" if self.dtype == torch.float32 else "bf16"
        # bfloat16 copies (made once on the CPU, see docs/SOUND_EFFECTS.md) halve the RAM needed while loading; the model runs in
        # bf16 anyway, so the output does not change. Full-precision runs (--precision fp32) keep the original files.
        managed_root = model_path("mmaudio", None)
        net_path = os.path.join(managed_root or root, "weights", "mmaudio_large_44k_v2.pth")
        clip_bf16 = os.path.join(root, "bf16", "DFN5B-CLIP-ViT-H-14-384.open_clip_pytorch_model.bf16.bin")
        if self.dtype == torch.bfloat16 and os.path.exists(net_path.replace(".pth", ".bf16.pth")):
            net_path = net_path.replace(".pth", ".bf16.pth")
        if self.dtype == torch.bfloat16 and os.path.exists(clip_bf16):
            import open_clip.pretrained as oc_pretrained
            import open_clip.factory as oc_factory
            original_download = oc_pretrained.download_pretrained_from_hf

            def bf16_download(model_id, filename=None, *args, **kwargs):
                if "DFN5B-CLIP" in str(model_id) and (filename is None or filename.endswith((".bin", ".safetensors"))):
                    return clip_bf16
                return original_download(model_id, filename, *args, **kwargs)

            oc_pretrained.download_pretrained_from_hf = bf16_download
            if hasattr(oc_factory, "download_pretrained_from_hf"):
                oc_factory.download_pretrained_from_hf = bf16_download
        self.weights = os.path.basename(net_path)
        with low_ram_torch_load(torch):
            self.net = get_my_mmaudio(self.cfg.model_name).to(self.device, self.dtype).eval()
            self.net.load_weights(torch.load(net_path, map_location="cpu", weights_only=True))
            self.features = FeaturesUtils(tod_vae_ckpt=os.path.join(root, "ext_weights", "v1-44.pth"),
                                          synchformer_ckpt=os.path.join(root, "ext_weights", "synchformer_state_dict.pth"),
                                          enable_conditions=True, mode=self.cfg.mode, bigvgan_vocoder_ckpt=None,
                                          need_vae_encoder=False).to(self.device, self.dtype).eval()
        torch.cuda.empty_cache()
        self.steps = job.get("steps") or 25
        self.cfg_strength = job.get("cfg") or 4.5
        self.sample_rate = self.cfg.seq_cfg.sampling_rate
        self.version = "MMAudio large_44k_v2 (code %s)" % catalog()["mmaudio"]["codeCommit"][:12]

    def make(self, clip):
        torch = self.torch
        seq_cfg = self.cfg.seq_cfg
        seq_cfg.duration = float(clip["seconds"])
        self.net.update_seq_lengths(seq_cfg.latent_seq_len, seq_cfg.clip_seq_len, seq_cfg.sync_seq_len)
        rng = torch.Generator(device=self.device)
        rng.manual_seed(int(clip["seed"]))
        fm = self.FlowMatching(min_sigma=0, inference_mode="euler", num_steps=self.steps)
        with torch.inference_mode():
            audios = self.generate_fn(None, None, [clip["prompt"]], negative_text=[clip.get("negativePrompt") or ""],
                                      feature_utils=self.features, net=self.net, fm=fm, rng=rng, cfg_strength=self.cfg_strength)
        audio = audios.float().cpu()[0]  # [channels, samples]
        return audio.numpy().T, self.sample_rate, {"steps": self.steps, "cfg": self.cfg_strength, "precision": self.precision, "weights": self.weights}


class AudioGenBackend:
    def __init__(self, job):
        import torch
        from audiocraft.models import AudioGen

        self.torch = torch
        # Memory-mapped checkpoint reads + a collection right after loading: the CPU copies of the LM (3.7 GB fp32) and t5-large
        # otherwise stay in RAM until the first clip and push free RAM under the watchdog's 10 GB floor.
        with low_ram_torch_load(torch):
            self.model = AudioGen.get_pretrained(model_path("audiogen", "facebook/audiogen-medium"), device="cuda")
        import gc
        gc.collect()
        torch.cuda.empty_cache()
        self.cfg_coef = job.get("cfg") or 3.0
        self.sample_rate = self.model.sample_rate
        self.version = "facebook/audiogen-medium (audiocraft 1.3.0)"

    def make(self, clip):
        torch = self.torch
        self.model.set_generation_params(duration=float(clip["seconds"]), use_sampling=True, top_k=250, cfg_coef=self.cfg_coef)
        torch.manual_seed(int(clip["seed"]))
        torch.cuda.manual_seed_all(int(clip["seed"]))
        state = {"last": 0.0}

        def progress(generated, to_generate):
            now = time.time()
            if now - state["last"] > 1.5:
                state["last"] = now
                send({"type": "progress", "stage": "generate", "clipPercent": round(100 * generated / max(1, to_generate)),
                      "message": "%s v%d: %d / %d tokens" % (clip["soundId"], clip["variation"], generated, to_generate)})

        self.model.set_custom_progress_callback(progress)
        with torch.inference_mode():
            wav = self.model.generate([clip["prompt"]], progress=False)
        audio = wav[0].float().cpu().numpy().T
        return audio, self.sample_rate, {"cfg": self.cfg_coef, "topK": 250, "precision": "fp16 (audiocraft default on CUDA)"}


class StableAudioBackend:
    def __init__(self, job):
        import torch
        from diffusers import StableAudioPipeline

        self.torch = torch
        dtype = torch.float32 if job.get("precision") == "fp32" else torch.float16
        self.precision = "fp32" if dtype == torch.float32 else "fp16"
        self.pipe = StableAudioPipeline.from_pretrained(model_path("stable-audio-open", "stabilityai/stable-audio-open-1.0"), torch_dtype=dtype).to("cuda")
        self.steps = job.get("steps") or 100
        self.guidance = job.get("cfg") or 7.0
        self.sample_rate = self.pipe.vae.sampling_rate
        self.version = "stabilityai/stable-audio-open-1.0 (diffusers StableAudioPipeline)"

    def make(self, clip):
        torch = self.torch
        generator = torch.Generator("cuda").manual_seed(int(clip["seed"]))
        with torch.inference_mode():
            result = self.pipe(clip["prompt"], negative_prompt=clip.get("negativePrompt") or None, num_inference_steps=self.steps,
                               audio_end_in_s=float(clip["seconds"]), num_waveforms_per_prompt=1, generator=generator,
                               guidance_scale=self.guidance)
        audio = result.audios[0].T.float().cpu().numpy()
        return audio, self.sample_rate, {"steps": self.steps, "cfg": self.guidance, "precision": self.precision}


BACKENDS = {"mmaudio": MMAudioBackend, "audiogen": AudioGenBackend, "stable-audio-open": StableAudioBackend}


def write_clip(clip, audio, sample_rate, params, model, backend, fmt, elapsed):
    import numpy as np
    import soundfile

    output = clip["output"]
    os.makedirs(os.path.dirname(output), exist_ok=True)
    audio = np.asarray(audio, dtype=np.float32)
    if audio.ndim == 1:
        audio = audio[:, None]
    peak = float(np.max(np.abs(audio))) if audio.size else 0.0
    finite = bool(np.isfinite(audio).all())
    audio = np.clip(np.nan_to_num(audio), -1.0, 1.0)
    temp = output + ".partial." + fmt
    soundfile.write(temp, audio, sample_rate, subtype="PCM_24" if fmt == "wav" else "PCM_24", format=fmt.upper())
    os.replace(temp, output)
    torch = backend.torch
    sidecar = {
        "tool": TOOL_VERSION,
        "soundId": clip["soundId"],
        "variation": clip["variation"],
        "model": model["id"],
        "modelTitle": model["title"],
        "modelVersion": backend.version,
        "source": "https://huggingface.co/%s" % model["repository"],
        "code": model["codeRepository"],
        "licence": model["licence"],
        "licenceUrl": model["licenceUrl"],
        "prompt": clip["prompt"],
        "negativePrompt": clip.get("negativePrompt", ""),
        "seed": clip["seed"],
        "requestedSeconds": clip["seconds"],
        "durationSeconds": round(audio.shape[0] / float(sample_rate), 3),
        "sampleRate": int(sample_rate),
        "channels": int(audio.shape[1]),
        "format": fmt,
        "peakBeforeClip": round(peak, 4),
        "allFinite": finite,
        "parameters": params,
        "device": torch.cuda.get_device_name(0),
        "torch": torch.__version__,
        "cuda": torch.version.cuda,
        "createdAt": utc_now(),
        "elapsedSeconds": round(elapsed, 2),
        "listenedBy": None,
        "extra": clip.get("extra", {}),
    }
    sidecar_path = os.path.splitext(output)[0] + ".json"
    with open(sidecar_path + ".partial", "w", encoding="utf-8") as handle:
        json.dump(sidecar, handle, ensure_ascii=False, indent=2)
    os.replace(sidecar_path + ".partial", sidecar_path)
    return sidecar


def command_generate(jobs_path):
    with open(jobs_path, "r", encoding="utf-8") as handle:
        job = json.load(handle)
    model = catalog()[job["model"]]
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")
    clips = [c for c in job["clips"] if not (os.path.exists(c["output"]) and os.path.exists(os.path.splitext(c["output"])[0] + ".json"))]
    send({"type": "progress", "stage": "load", "percent": 1, "message": "Loading %s" % model["title"]})
    started = time.time()
    backend = BACKENDS[model["id"]](job)
    send({"type": "progress", "stage": "load", "percent": 3, "message": "%s loaded in %.0f s" % (model["title"], time.time() - started),
          "vramAllocatedGb": round(backend.torch.cuda.max_memory_allocated() / 1e9, 2)})
    total = len(clips)
    for index, clip in enumerate(clips):
        send({"type": "progress", "stage": "generate", "percent": round(3 + 96 * index / max(1, total)), "done": index, "total": total,
              "message": "%s v%d (%d/%d)" % (clip["soundId"], clip["variation"], index + 1, total)})
        clip_started = time.time()
        try:
            audio, sample_rate, params = backend.make(clip)
            backend.torch.cuda.synchronize()
        except RuntimeError as error:
            text = str(error)
            if "CUDA" in text or "cuda" in text or "CUBLAS" in text:
                send({"type": "error", "code": "cuda", "error": "CUDA failure while making %s: %s" % (clip["soundId"], text[:300])})
                sys.exit(3)
            raise
        sidecar = write_clip(clip, audio, sample_rate, params, model, backend, job.get("format", "wav"), time.time() - clip_started)
        send({"type": "clip", "output": clip["output"], "soundId": clip["soundId"], "variation": clip["variation"],
              "seconds": sidecar["durationSeconds"], "elapsed": sidecar["elapsedSeconds"], "peak": sidecar["peakBeforeClip"],
              "vramPeakGb": round(backend.torch.cuda.max_memory_allocated() / 1e9, 2)})
    send({"type": "result", "made": total, "seconds": round(time.time() - started, 1),
          "vramPeakGb": round(backend.torch.cuda.max_memory_allocated() / 1e9, 2)})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["check", "download", "generate"])
    parser.add_argument("--model")
    parser.add_argument("--jobs")
    args = parser.parse_args()
    try:
        if args.command == "check":
            command_check(args.model)
        elif args.command == "download":
            command_download(args.model)
        else:
            command_generate(args.jobs)
    except SystemExit:
        raise
    except Exception as error:
        text = "%s: %s" % (type(error).__name__, error)
        code = "cuda" if ("CUDA" in text and "out of memory" not in text) else ("oom" if "out of memory" in text else "error")
        send({"type": "error", "code": code, "error": text[:600], "details": traceback.format_exc()[-3000:]})
        sys.exit(3 if code == "cuda" else 1)


if __name__ == "__main__":
    main()
