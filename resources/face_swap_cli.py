"""Isolated FaceFusion installation and CUDA-only video jobs. No changes to ComfyUI.

The parent Electron job owns this process tree, including uv, Python and FFmpeg.
Only model downloads contact the network; source portraits and videos stay local.
"""
import argparse
import json
import math
import os
from pathlib import Path
import re
import shutil
import site
import subprocess
import sys
import uuid
import zlib
from model_versions import selected_model

VERSION = "3.9.2"
COMMIT = "decc6c9d8f8e014878624452c6e8fe208726b4ec"
MODELS = ("hyperswap_1a_256", "hyperswap_1b_256", "hyperswap_1c_256", "inswapper_128_fp16")
SCRIPT = str(Path(__file__).resolve())
DLL_HANDLES = []


def emit(kind, **values):
    print("VOICY_JSON:" + json.dumps({"type": kind, **values}), flush=True)


def run(command, **kwargs):
    subprocess.run([str(x) for x in command], check=True, **kwargs)


def paths(root):
    root = Path(root).resolve()
    engine = root / "facefusion" / VERSION
    python = engine / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    return root, engine, python


def engine_env(root):
    return {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1",
            "UV_CACHE_DIR": str(root / "facefusion" / ".cache"),
            "UV_PYTHON_INSTALL_DIR": str(root / "facefusion" / "python"),
            "PIP_CACHE_DIR": str(root / "facefusion" / ".pip-cache")}


def install(root):
    root, engine, python = paths(root)
    if not shutil.which("git"):
        raise RuntimeError("Install Git for Windows, then choose Install / repair again.")
    if not engine.exists():
        engine.parent.mkdir(parents=True, exist_ok=True)
        emit("progress", message="Downloading FaceFusion " + VERSION)
        run(["git", "clone", "--branch", VERSION, "--depth", "1",
             "https://github.com/facefusion/facefusion.git", engine])
    revision = subprocess.check_output(["git", "-C", str(engine), "rev-parse", "HEAD"], text=True).strip()
    if revision != COMMIT:
        raise RuntimeError("The managed FaceFusion folder has a different revision. Choose a new model root.")
    env = engine_env(root)
    uv = shutil.which("uv")
    local_uv = Path.home() / ".local" / "bin" / "uv.exe"
    if not uv and local_uv.is_file():
        uv = str(local_uv)
    emit("progress", message="Installing an isolated Python 3.12 environment on the model drive")
    if not python.is_file():
        if uv:
            run([uv, "venv", "--python", "3.12", engine / ".venv"], env=env)
        elif sys.version_info >= (3, 12):
            run([sys.executable, "-m", "venv", engine / ".venv"], env=env)
        else:
            raise RuntimeError("Install uv (https://docs.astral.sh/uv/getting-started/installation/) or select Python 3.12 in setup.")
    # Match FaceFusion's cuda@12 installer; never install competing CPU ONNX packages.
    requirements = [line.strip() for line in (engine / "requirements.txt").read_text().splitlines()
                    if line.strip() and not line.startswith("onnxruntime")]
    requirements += ["onnxruntime-gpu[cuda,cudnn]==1.24.4"]
    emit("progress", message="Installing FaceFusion and CUDA 12 dependencies")
    if uv:
        run([uv, "pip", "install", "--python", python, *requirements], env=env)
    else:
        run([python, "-m", "pip", "install", *requirements], env=env)
    run([python, SCRIPT, "probe", "--root", root], env=env)


def load_cuda():
    # cuDNN loads additional engine DLLs lazily during Conv, beyond ORT's preload list.
    if os.name == "nt" and not DLL_HANDLES:
        bins = [folder for base in site.getsitepackages() for folder in Path(base).glob("nvidia/*/bin") if folder.is_dir()]
        os.environ["PATH"] = os.pathsep.join([*(str(folder) for folder in bins), os.environ.get("PATH", "")])
        DLL_HANDLES.extend(os.add_dll_directory(str(folder)) for folder in bins)
    import onnxruntime as ort
    ort.preload_dlls(directory="")
    if "CUDAExecutionProvider" not in ort.get_available_providers():
        raise RuntimeError("CUDA is unavailable. Choose Install / repair to install the NVIDIA runtime.")
    # A provider listing alone does not detect missing DLLs or an incompatible driver.
    import numpy as np
    import onnx
    from onnx import TensorProto, helper
    graph = helper.make_graph([helper.make_node("Conv", ["a", "b"], ["out"])], "voicy-cuda",
        [helper.make_tensor_value_info("a", TensorProto.FLOAT, [1, 1, 5, 5]),
         helper.make_tensor_value_info("b", TensorProto.FLOAT, [1, 1, 3, 3])],
        [helper.make_tensor_value_info("out", TensorProto.FLOAT, [1, 1, 3, 3])])
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 13)], ir_version=8)
    session = ort.InferenceSession(model.SerializeToString(), providers=["CUDAExecutionProvider"])
    session.disable_fallback()
    if "CUDAExecutionProvider" not in session.get_providers():
        raise RuntimeError("CUDA could not initialize. Check the NVIDIA driver and choose Install / repair.")
    result = session.run(None, {"a": np.ones((1, 1, 5, 5), dtype=np.float32), "b": np.ones((1, 1, 3, 3), dtype=np.float32)})
    if not np.allclose(result[0], 9):
        raise RuntimeError("The CUDA convolution check produced an unexpected result.")
    return ort


def configure(engine, model):
    os.chdir(engine)
    sys.path.insert(0, str(engine))
    configure_download_urls()
    from facefusion.program import create_program
    from facefusion.args import apply_args
    from facefusion import state_manager, logger
    args = vars(create_program().parse_args(["headless-run", "--processors", "face_swapper",
        "--face-swapper-model", model, "--execution-providers", "cuda",
        "--face-mask-types", "box", "occlusion", "--download-providers", "github", "huggingface"]))
    apply_args(args, state_manager.init_item)
    logger.init("info")
    apply_selected_swapper(model)


def apply_selected_swapper(model):
    selected = selected_model(model)
    if not selected:
        return
    from facefusion.processors.modules.face_swapper import core as swapper
    options = swapper.get_model_options()
    for group in ("hashes", "sources"):
        for asset in options[group].values():
            path = Path(selected["path"]) / Path(asset["path"]).name
            if path.is_file():
                asset["path"] = str(path)


def configure_download_urls():
    # Upstream probes hosts while constructing every model's metadata, even offline.
    # Resolve official asset URLs directly; downloads still validate upstream hashes.
    from facefusion import download
    download.resolve_download_url = lambda release, name: f"https://github.com/facefusion/facefusion-assets/releases/download/{release}/{name}"


def crc32_file(path):
    checksum = 0
    with Path(path).open("rb") as file:
        for chunk in iter(lambda: file.read(4 * 1024 * 1024), b""):
            checksum = zlib.crc32(chunk, checksum)
    return format(checksum, "08x")


def download_asset(asset, expected_hash=None):
    path = Path(asset["path"])
    if path.is_file():
        if expected_hash and crc32_file(path) == expected_hash:
            return
        if not expected_hash and re.fullmatch(r"[0-9a-f]{8}", path.read_text().strip()):
            return
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".download")
    primary = asset["url"]
    # Both locations are official FaceFusion model distribution endpoints.
    release, name = primary.rsplit("/", 2)[-2:]
    urls = [primary, f"https://huggingface.co/facefusion/{release}/resolve/main/{name}"]
    try:
        for url in urls:
            emit("progress", message="Downloading " + path.name)
            result = subprocess.run(["curl", "--fail", "--location", "--silent", "--show-error", "--retry", "3",
                "--retry-all-errors", "--connect-timeout", "15", "--max-time", "1800", "--output", str(temporary), url])
            if result.returncode == 0:
                valid = crc32_file(temporary) == expected_hash if expected_hash else bool(re.fullmatch(r"[0-9a-f]{8}", temporary.read_text().strip()))
                if valid:
                    temporary.replace(path)
                    return
        raise RuntimeError(f"Could not download and verify {path.name}. Check your network and choose Install / repair.")
    finally:
        temporary.unlink(missing_ok=True)


def prepare(root, model):
    root, engine, python = paths(root)
    if Path(sys.executable).resolve() != python.resolve():
        run([python, SCRIPT, "prepare", "--root", root, "--model", model], env=engine_env(root))
        return
    load_cuda()
    configure(engine, model)
    from facefusion.processors.modules.face_swapper import core as swapper
    emit("progress", message="Downloading and verifying " + model + " and face detection models")
    required = set()
    for module in [*swapper.get_common_modules(), swapper]:
        if hasattr(module, "collect_model_downloads"):
            hashes, sources = module.collect_model_downloads()
        else:
            options = module.get_model_options()
            hashes, sources = options["hashes"], options["sources"]
        for asset in hashes.values():
            download_asset(asset)
            required.add(Path(asset["path"]))
        for asset in sources.values():
            checksum = Path(asset["path"]).with_suffix(".hash").read_text().strip()
            download_asset(asset, checksum)
            required.add(Path(asset["path"]))
    files = [{"path": str(file.relative_to(engine)), "size": file.stat().st_size,
              "mtime": file.stat().st_mtime_ns} for file in sorted(required) if file.is_relative_to(engine)]
    (engine / ("voicy-" + model + ".json")).write_text(json.dumps(files), encoding="utf-8")
    emit("progress", message=model + " ready")


def model_ready(engine, model):
    try:
        if selected_model(model):
            return True
        files = json.loads((engine / ("voicy-" + model + ".json")).read_text(encoding="utf-8"))
        return bool(files) and all((engine / f["path"]).stat().st_size == f["size"]
            and (engine / f["path"]).stat().st_mtime_ns == f["mtime"] for f in files)
    except (OSError, ValueError, KeyError, TypeError, RuntimeError):
        return False


def status(root):
    root, engine, python = paths(root)
    installed = python.is_file() and (engine / "facefusion.py").is_file()
    cuda = False
    diagnostic = "Install a model to set up the local CUDA engine."
    if installed:
        check = subprocess.run([str(python), SCRIPT, "probe", "--root", str(root)],
            capture_output=True, text=True, timeout=60, env=engine_env(root))
        cuda = check.returncode == 0
        diagnostic = "CUDA ready · local GPU processing" if cuda else (check.stderr or check.stdout)[-2000:].strip()
    emit("result", status={"version": VERSION, "installed": installed, "cudaAvailable": cuda,
        "diagnostic": diagnostic, "models": [{"id": m, "ready": installed and model_ready(engine, m)} for m in MODELS]})


def video_info(path):
    result = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=avg_frame_rate,duration:format=duration", "-of", "json", str(path)], text=True)
    info = json.loads(result)
    stream = info["streams"][0]
    numerator, denominator = map(float, stream["avg_frame_rate"].split("/"))
    fps = numerator / denominator
    duration = float(stream.get("duration") or info["format"]["duration"])
    if not math.isfinite(fps) or fps <= 0 or not math.isfinite(duration) or duration <= 0:
        raise RuntimeError("The target video has no valid duration or frame rate.")
    return fps, duration


def has_audio(path):
    result = subprocess.check_output(["ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "stream=codec_type", "-of", "json", str(path)], text=True)
    return bool(json.loads(result).get("streams"))


def generate(root, request_path, output_directory, job_id):
    root, engine, python = paths(root)
    if not python.is_file():
        raise RuntimeError("Install a face swap model first.")
    request = json.loads(Path(request_path).read_text(encoding="utf-8"))
    model = request["model"]
    if model not in MODELS or not model_ready(engine, model):
        raise RuntimeError("Install / repair the selected model first.")
    source, target = Path(request["sourcePath"]), Path(request["targetPath"])
    if not source.is_file() or source.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
        raise RuntimeError("Choose a PNG, JPEG or WebP source portrait.")
    if not target.is_file() or target.suffix.lower() not in (".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"):
        raise RuntimeError("Choose a supported target video.")
    fps, duration = video_info(target)
    start = request["startSeconds"]
    if not isinstance(start, (int, float)) or not math.isfinite(start) or not 0 <= start < duration:
        raise RuntimeError("Start time must be within the target video.")
    output_directory = Path(output_directory).resolve()
    output_directory.mkdir(parents=True, exist_ok=True)
    suffix = "preview" if request["preview"] else "swap"
    safe_name = re.sub(r"[^\w -]", "_", target.stem)[:80]
    output = output_directory / f"{safe_name}-{model}-{suffix}-{job_id}.mp4"
    temporary = root / "facefusion" / "temp" / job_id
    temporary.mkdir(parents=True, exist_ok=False)
    args = ["headless-run", "--source-paths", str(source.resolve()), "--target-path", str(target.resolve()),
        "--output-path", str(output), "--processors", "face_swapper", "--face-swapper-model", model,
        "--face-swapper-pixel-boost", f"{request['pixelBoost']}x{request['pixelBoost']}",
        "--face-selector-mode", request["selection"], "--face-selector-order", "large-small",
        "--reference-face-position", str(request["facePosition"]), "--reference-frame-number", str(round(start * fps)),
        "--face-mask-types", "box", "occlusion", "--execution-providers", "cuda",
        "--execution-thread-count", "4", "--video-memory-strategy", "moderate",
        "--output-video-encoder", "libx264", "--output-audio-encoder", "aac", "--output-video-quality", "85",
        "--trim-frame-start", str(round(start * fps)), "--temp-path", str(temporary),
        "--jobs-path", str(temporary / "jobs"), "--download-providers", "github", "huggingface"]
    if request["preview"]:
        args += ["--trim-frame-end", str(max(round(start * fps) + 1, round(min(duration, start + 3) * fps)))]
    emit("progress", message="Rendering a 3 second preview" if request["preview"] else "Swapping faces on your GPU")
    try:
        run([python, SCRIPT, "execute", "--root", root, "--", *args], env=engine_env(root))
        if not output.is_file() or output.stat().st_size == 0:
            raise RuntimeError("FaceFusion returned no video. Check that the source and reference frame contain a clear face.")
        if has_audio(target) and not has_audio(output):
            raise RuntimeError("The video rendered, but its audio could not be restored. Check FFmpeg and retry.")
        metadata = output.with_suffix(".json")
        metadata.write_text(json.dumps({"engine": "FaceFusion", "version": VERSION, "provider": "cuda",
            "model": model, "preview": request["preview"], "startSeconds": start,
            "selection": request["selection"], "facePosition": request["facePosition"],
            "pixelBoost": request["pixelBoost"], "audioPreserved": has_audio(output),
            "outputPath": str(output)}, indent=2), encoding="utf-8")
        emit("result", result={"outputPath": str(output), "metadataPath": str(metadata), "preview": request["preview"]})
    except BaseException:
        output.unlink(missing_ok=True)
        raise
    finally:
        shutil.rmtree(temporary, ignore_errors=True)


def execute(root, args):
    _, engine, _ = paths(root)
    ort = load_cuda()
    # Fail explicitly if a requested CUDA session falls back after initialization.
    original = ort.InferenceSession
    class CudaSession(original):
        def __init__(self, *session_args, **kwargs):
            super().__init__(*session_args, **kwargs)
            self.disable_fallback()
            providers = kwargs.get("providers", [])
            if any((p[0] if isinstance(p, tuple) else p) == "CUDAExecutionProvider" for p in providers):
                if "CUDAExecutionProvider" not in self.get_providers():
                    raise RuntimeError("CUDA initialization failed; refusing CPU fallback.")
    ort.InferenceSession = CudaSession
    os.chdir(engine)
    sys.path.insert(0, str(engine))
    configure_download_urls()
    sys.argv = [str(engine / "facefusion.py"), *args]
    from facefusion.program import create_program
    from facefusion.args import apply_args
    from facefusion import state_manager
    options = vars(create_program().parse_args(args))
    apply_args(options, state_manager.init_item)
    apply_selected_swapper(options["face_swapper_model"])
    from facefusion.processors.modules.face_swapper import core as swapper
    if not swapper.pre_check():
        raise RuntimeError("Model verification failed. Choose Install / repair.")
    if options["face_selector_mode"] == "reference":
        from facefusion.face_creator import get_static_faces
        from facefusion.vision import read_static_video_frame
        frame = read_static_video_frame(options["target_path"], options["reference_frame_number"])
        faces = get_static_faces([frame])
        if options["reference_face_position"] >= len(faces):
            raise RuntimeError(f"Reference face {options['reference_face_position']} is absent from the start frame. Choose another index or start time.")
    from facefusion.core import cli
    cli()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["status", "install", "prepare", "probe", "generate", "execute"])
    parser.add_argument("--root", required=True)
    parser.add_argument("--model", choices=MODELS, default=MODELS[0])
    parser.add_argument("--request")
    parser.add_argument("--output")
    parser.add_argument("--job-id", default=str(uuid.uuid4()))
    argv = sys.argv[1:]
    split = argv.index("--") if "--" in argv else len(argv)
    args = parser.parse_args(argv[:split])
    for dependency in ("ffmpeg", "ffprobe", "curl"):
        if args.command != "status" and not shutil.which(dependency):
            raise RuntimeError(f"{dependency} is missing. Install FFmpeg and Windows curl or configure the FFmpeg folder.")
    if args.command == "status": status(args.root)
    elif args.command == "install":
        install(args.root)
        prepare(args.root, args.model)
    elif args.command == "prepare": prepare(args.root, args.model)
    elif args.command == "probe": load_cuda()
    elif args.command == "generate": generate(args.root, args.request, args.output, args.job_id)
    elif args.command == "execute": execute(args.root, argv[split + 1:])


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        # Child errors already carry structured diagnostics; do not hide them.
        sys.exit(error.returncode)
    except Exception as error:
        emit("error", error=str(error))
        print(str(error), file=sys.stderr, flush=True)
        sys.exit(1)
