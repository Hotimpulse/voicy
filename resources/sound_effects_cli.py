"""Voicy sound effects - headless command line and the engine behind the Sound effects page.

Runs with any Python 3.10+ (standard library only). Each model lives in its own virtual environment under the
models root; generation runs in `sound_effects_worker.py` inside that environment, watched by this process.

  python sound_effects_cli.py status   [--root DIR]
  python sound_effects_cli.py install  --model ID [--root DIR] [--python BASE_PYTHON]
  python sound_effects_cli.py download --model ID [--root DIR]
  python sound_effects_cli.py generate --model ID --prompt TEXT [--negative TEXT] [--duration S] [--seed N]
                                       [--variations N] [--format wav|flac] --out DIR [--name NAME]
  python sound_effects_cli.py batch    --list sound-list.json --model ID[,ID...] --out DIR [--ids a,b] [--priority P1,P2]
                                       [--variations N] [--max-clips N] [--format wav|flac]

Every line meant for a program starts with `VOICY_JSON:` followed by one JSON object (type = progress | log | result |
error | health). Exit codes: 0 ok, 1 error, 2 bad arguments, 5 stopped by the GPU watchdog, 6 model gated (needs the
owner's Hugging Face access), 7 model not installed, 8 GPU not ready (busy or too hot) and no wait was requested.
Batches are resumable: a clip whose audio file and sidecar JSON both exist is skipped.
"""
import argparse
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile
from model_versions import selected_model

HERE = os.path.dirname(os.path.abspath(__file__))
CATALOG_PATH = os.path.join(HERE, "sound-effects-models.json")
WORKER_PATH = os.path.join(HERE, "sound_effects_worker.py")
IS_WINDOWS = sys.platform == "win32"
NO_WINDOW = 0x08000000 if IS_WINDOWS else 0

EXIT_ERROR, EXIT_ARGS, EXIT_WATCHDOG, EXIT_GATED, EXIT_NOT_INSTALLED, EXIT_NOT_READY = 1, 2, 5, 6, 7, 8


def send(payload):
    print("VOICY_JSON:" + json.dumps(payload, ensure_ascii=False), flush=True)


def utc_now():
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


class CliError(Exception):
    def __init__(self, message, code="error", exit_code=EXIT_ERROR):
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code


def load_catalog():
    with open(CATALOG_PATH, "r", encoding="utf-8") as handle:
        return {model["id"]: model for model in json.load(handle)["models"]}


def default_root():
    if os.environ.get("VOICY_SFX_ROOT"):
        return os.environ["VOICY_SFX_ROOT"]
    if IS_WINDOWS and os.path.isdir(r"G:\COMFY_MODELS"):
        return r"G:\COMFY_MODELS\models\audio"
    base = os.environ.get("APPDATA") or os.path.expanduser("~")
    return os.path.join(base, "Voicy", "sound-effects-models")


def env_dir(root, model_id):
    return os.path.join(root, "envs", model_id)


def env_python(root, model_id):
    folder = env_dir(root, model_id)
    return os.path.join(folder, "Scripts", "python.exe") if IS_WINDOWS else os.path.join(folder, "bin", "python")


def ready_marker(root, model_id):
    return os.path.join(env_dir(root, model_id), "voicy-sound-effects-ready.json")


def requirements_path(model):
    return os.path.join(HERE, model["requirements"])


def file_digest(path, algorithm="sha256", chunk=8 * 1024 * 1024):
    digest = hashlib.new(algorithm)
    with open(path, "rb") as handle:
        while True:
            block = handle.read(chunk)
            if not block:
                break
            digest.update(block)
    return digest.hexdigest()


def requirements_fingerprint(model):
    digest = hashlib.sha256()
    with open(requirements_path(model), "rb") as handle:
        digest.update(handle.read())
    digest.update(json.dumps(model.get("noDepsPackages", [])).encode())
    return digest.hexdigest()[:16]


def model_env(root, model_id, extra=None):
    """Environment for every child process: caches on the models root, never on C:."""
    env = dict(os.environ)
    if model_id != "stable-audio-open":
        env.pop("HF_TOKEN", None)  # only the owner's own Hugging Face login may unlock the gated model
    model_dir = os.path.join(root, model_id)
    env.update({
        "HF_HOME": os.path.join(model_dir, "hf"),
        "HF_HUB_CACHE": os.path.join(model_dir, "hf", "hub"),
        "HUGGINGFACE_HUB_CACHE": os.path.join(model_dir, "hf", "hub"),
        "TRANSFORMERS_CACHE": os.path.join(model_dir, "hf", "hub"),
        "AUDIOCRAFT_CACHE_DIR": os.path.join(model_dir, "hf", "hub"),
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "TORCH_HOME": os.path.join(model_dir, "torch"),
        "XDG_CACHE_HOME": os.path.join(model_dir, "cache"),
        "PIP_CACHE_DIR": os.path.join(root, "pip-cache"),
        "TMP": os.path.join(root, "tmp"),
        "TEMP": os.path.join(root, "tmp"),
        "PYTHONUNBUFFERED": "1",
        "PYTHONIOENCODING": "utf-8",
        "VOICY_SFX_ROOT": root,
    })
    os.makedirs(env["TMP"], exist_ok=True)
    if extra:
        env.update(extra)
    return env


# ---------------------------------------------------------------- status

def missing_model_files(root, model, downloaded_files=None):
    """Check the files the offline loaders actually request, not just an old completion marker.

    Hub loaders use the cached main ref. A snapshot directory alone (or an incomplete blob) is not sufficient.
    Compare recorded sizes as well, without re-hashing multi-GB weights on every status refresh.
    """
    selected = selected_model(model["id"])
    try:
        rows = downloaded_files
        if rows is None:
            with open(os.path.join(root, model["id"], "weights-ready.json"), encoding="utf-8") as handle:
                rows = json.load(handle).get("files", [])
        sizes = {os.path.normcase(os.path.realpath(os.path.join(root, row["path"]))): row["bytes"] for row in rows}
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        sizes = {}
    missing = []

    def check(path, label):
        try:
            size = os.path.getsize(path)
            expected = sizes.get(os.path.normcase(os.path.realpath(path)))
            if not os.path.isfile(path) or size <= 0 or (expected is not None and size != expected):
                missing.append(label)
        except OSError:
            missing.append(label)

    for item in model.get("files", []):
        if selected and model["id"] == "mmaudio" and item["path"].endswith("weights/mmaudio_large_44k_v2.pth"):
            continue
        check(os.path.join(root, item["path"]), item["path"])
    for group in model.get("hubFiles", []):
        if selected and group["repo"] == model["repository"]:
            for filename in group["files"]:
                check(os.path.join(selected["path"], filename), group["repo"] + "/" + filename)
            continue
        cache = os.path.join(root, model["id"], "hf", "hub", "models--" + group["repo"].replace("/", "--"))
        try:
            with open(os.path.join(cache, "refs", "main"), encoding="utf-8") as handle:
                revision = handle.read().strip()
            if not re.fullmatch(r"[0-9a-f]{40}", revision):
                raise ValueError("Invalid cached revision")
        except (OSError, ValueError):
            revision = "missing-ref"
        for filename in group["files"]:
            check(os.path.join(cache, "snapshots", revision, filename), group["repo"] + "/" + filename)
    return missing


def model_status(root, model):
    model_id = model["id"]
    python = env_python(root, model_id)
    marker = ready_marker(root, model_id)
    installed = False
    if os.path.exists(python) and os.path.exists(marker):
        try:
            with open(marker, "r", encoding="utf-8") as handle:
                installed = json.load(handle).get("requirements") == requirements_fingerprint(model)
        except (OSError, ValueError):
            installed = False
    missing = missing_model_files(root, model)
    weights = os.path.exists(os.path.join(root, model_id, "weights-ready.json")) and not missing
    gated_note = os.path.exists(os.path.join(root, model_id, "gated.json"))
    state = "ready" if installed and weights else ("needs-weights" if installed else "not-installed")
    if state == "needs-weights" and model.get("gated") and gated_note:
        state = "gated"
    return {
        "id": model_id,
        "title": model["title"],
        "state": state,
        "environment": env_dir(root, model_id),
        "environmentInstalled": installed,
        "weightsReady": weights,
        "missingFiles": missing,
        "gated": bool(model.get("gated")),
        "licence": model["licence"],
        "licenceUrl": model["licenceUrl"],
        "runtime": model["runtime"],
    }


def command_status(args, catalog):
    result = {"root": args.root, "models": [model_status(args.root, m) for m in catalog.values()]}
    send({"type": "result", "status": result})
    return 0


# ---------------------------------------------------------------- process helpers

def kill_tree(process):
    if process.poll() is not None:
        return
    if IS_WINDOWS:
        subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True, creationflags=NO_WINDOW)
    else:
        process.kill()
    try:
        process.wait(timeout=30)
    except subprocess.TimeoutExpired:
        process.kill()


def run_streaming(command, env, on_line, cwd=None, watchdog=None):
    """Runs a child, forwards its lines; returns (exit_code, last VOICY_JSON payload of type error or result)."""
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, cwd=cwd,
                               creationflags=NO_WINDOW, bufsize=1, text=True, encoding="utf-8", errors="replace")
    if watchdog:
        watchdog.attach(process)
    last = {}
    try:
        for raw in process.stdout:
            line = raw.rstrip("\r\n")
            if not line.strip():
                continue
            if line.startswith("VOICY_JSON:"):
                try:
                    payload = json.loads(line[len("VOICY_JSON:"):])
                except ValueError:
                    payload = {"type": "log", "message": line}
                if payload.get("type") in ("error", "result"):
                    last = payload
                on_line(payload)
            else:
                on_line({"type": "log", "message": line[-400:]})
                if watchdog and re.search(r"CUDA error|unknown error|device-side assert|CUBLAS_STATUS|cudaErrorLaunchTimeout", line):
                    watchdog.trip("CUDA error reported by the worker: " + line[-200:])
        process.wait()
    finally:
        if watchdog:
            watchdog.detach()
        kill_tree(process)
    return process.returncode, last


# ---------------------------------------------------------------- GPU health and watchdog

def nvidia_smi():
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.used,memory.total,temperature.gpu,power.draw,utilization.gpu",
                              "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=20,
                             creationflags=NO_WINDOW).stdout.strip().splitlines()[0]
        used, total, temp, power, util = [part.strip() for part in out.split(",")]
        return {"vramUsedMb": float(used), "vramTotalMb": float(total), "temperatureC": float(temp),
                "powerW": float(power) if power not in ("[N/A]", "") else None, "utilization": float(util)}
    except Exception as error:  # nvidia-smi missing or busy
        return {"error": str(error)}


def gpu_processes():
    try:
        out = subprocess.run(["nvidia-smi", "--query-compute-apps=pid,process_name,used_memory", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=20, creationflags=NO_WINDOW).stdout
        rows = []
        for line in out.strip().splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) == 3:
                rows.append({"pid": parts[0], "name": os.path.basename(parts[1]), "usedMb": parts[2]})
        return rows
    except Exception:
        return []


def free_ram_gb():
    if IS_WINDOWS:
        import ctypes

        class MemoryStatus(ctypes.Structure):
            _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong), ("ullTotalPhys", ctypes.c_ulonglong),
                        ("ullAvailPhys", ctypes.c_ulonglong), ("ullTotalPageFile", ctypes.c_ulonglong),
                        ("ullAvailPageFile", ctypes.c_ulonglong), ("ullTotalVirtual", ctypes.c_ulonglong),
                        ("ullAvailVirtual", ctypes.c_ulonglong), ("sullAvailExtendedVirtual", ctypes.c_ulonglong)]

        status = MemoryStatus()
        status.dwLength = ctypes.sizeof(MemoryStatus)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
        return status.ullAvailPhys / 1e9
    try:
        with open("/proc/meminfo", "r", encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("MemAvailable:"):
                    return int(line.split()[1]) / 1e6
    except OSError:
        pass
    return 0.0


def driver_reset_count(since):
    """Count of Windows System-log nvlddmkm event 153 (GPU timeout / driver reset) since a datetime (local)."""
    if not IS_WINDOWS:
        return 0
    stamp = since.strftime("%Y-%m-%dT%H:%M:%S")
    script = ("(Get-WinEvent -FilterHashtable @{LogName='System'; ProviderName='nvlddmkm'; Id=153; StartTime=[datetime]'%s'} "
              "-ErrorAction SilentlyContinue | Measure-Object).Count") % stamp
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True, text=True, timeout=120,
                             creationflags=NO_WINDOW).stdout.strip()
        return int(out or "0")
    except Exception:
        return -1


class Watchdog:
    """Stops the worker when the GPU or the machine shows trouble. Never touches other processes."""

    def __init__(self, args):
        self.max_vram_mb = args.max_vram_gb * 1024
        self.max_temp = args.max_temp
        self.min_free_ram = args.min_free_ram_gb
        self.min_free_ram_loading = min(args.min_free_ram_gb, args.min_free_ram_gb_loading)
        self.loading = True   # weights are read from disk through RAM before they reach the GPU (short peak)
        self.enabled = not args.no_watchdog
        self.started = datetime.datetime.now()
        self.process = None
        self.reason = ""
        self.peak = {"vramUsedMb": 0.0, "temperatureC": 0.0, "powerW": 0.0, "minFreeRamGb": 1e9}
        self._stop = threading.Event()
        self._threads = []

    def attach(self, process):
        self.process = process
        if not self.enabled:
            return
        self._stop.clear()
        self._threads = [threading.Thread(target=self._fast_loop, daemon=True),
                         threading.Thread(target=self._event_loop, daemon=True)]
        for thread in self._threads:
            thread.start()

    def detach(self):
        self._stop.set()
        self.process = None

    def trip(self, reason):
        if not self.reason:
            self.reason = reason
            send({"type": "error", "code": "watchdog", "error": "Stopped by the GPU watchdog: " + reason})
        if self.process is not None:
            kill_tree(self.process)

    def _fast_loop(self):
        while not self._stop.wait(4):
            reading = nvidia_smi()
            ram = free_ram_gb()
            self.peak["minFreeRamGb"] = min(self.peak["minFreeRamGb"], ram)
            if "error" in reading:
                continue
            self.peak["vramUsedMb"] = max(self.peak["vramUsedMb"], reading["vramUsedMb"])
            self.peak["temperatureC"] = max(self.peak["temperatureC"], reading["temperatureC"])
            self.peak["powerW"] = max(self.peak["powerW"], reading["powerW"] or 0)
            if reading["vramUsedMb"] > self.max_vram_mb:
                self.trip("VRAM in use %.1f GB > %.1f GB" % (reading["vramUsedMb"] / 1024, self.max_vram_mb / 1024))
            elif reading["temperatureC"] > self.max_temp:
                self.trip("GPU core %.0f C > %.0f C" % (reading["temperatureC"], self.max_temp))
            elif ram < (self.min_free_ram_loading if self.loading else self.min_free_ram):
                self.trip("free RAM %.1f GB < %.1f GB%s" % (ram, self.min_free_ram_loading if self.loading else self.min_free_ram,
                                                             " (while loading the model)" if self.loading else ""))

    def _event_loop(self):
        while not self._stop.wait(20):
            count = driver_reset_count(self.started)
            if count > 0:
                self.trip("new nvlddmkm event 153 (GPU timeout / driver reset) in the Windows System log")


def health_snapshot(label):
    reading = nvidia_smi()
    payload = {"type": "health", "label": label, "time": utc_now(), "gpu": reading, "freeRamGb": round(free_ram_gb(), 1),
               "gpuProcesses": gpu_processes()}
    send(payload)
    return payload


def wait_until_ready(args):
    """Preflight: wait (never kill) until other processes leave the GPU, it is cool and RAM is free."""
    deadline = time.time() + max(0, args.wait_ready)
    while True:
        snapshot = health_snapshot("preflight")
        gpu = snapshot["gpu"]
        problems = []
        if "error" in gpu:
            problems.append("nvidia-smi failed: " + gpu["error"])
        else:
            if gpu["vramUsedMb"] > args.max_start_vram_gb * 1024:
                names = ", ".join("%s (%s MB)" % (p["name"], p["usedMb"]) for p in snapshot["gpuProcesses"]) or "unknown"
                problems.append("%.1f GB VRAM already in use by: %s" % (gpu["vramUsedMb"] / 1024, names))
            if gpu["temperatureC"] > args.max_start_temp:
                problems.append("GPU core %.0f C (start below %.0f C)" % (gpu["temperatureC"], args.max_start_temp))
        if snapshot["freeRamGb"] < args.min_start_ram_gb:
            problems.append("free RAM %.1f GB (need %.0f GB)" % (snapshot["freeRamGb"], args.min_start_ram_gb))
        if not problems:
            return
        if time.time() >= deadline:
            raise CliError("GPU not ready: " + "; ".join(problems), "gpu-not-ready", EXIT_NOT_READY)
        send({"type": "progress", "stage": "waiting", "message": "Waiting for the GPU: " + "; ".join(problems)})
        time.sleep(30)


# ---------------------------------------------------------------- install

def describe_pip(line):
    for pattern, text in ((r"^Collecting\s+(.*)", "Finding {}"), (r"^Downloading\s+(.*)", "Downloading {}"),
                          (r"^Installing collected packages", "Installing downloaded Python packages"),
                          (r"^Successfully installed", "Python packages installed"),
                          (r"^Requirement already satisfied: (\S+)", "Already installed: {}")):
        match = re.match(pattern, line)
        if match:
            return text.format(*(g[:120] for g in match.groups()))
    return None


def fetch_code_archive(root, model):
    """MMAudio's official code at the pinned commit (zip from GitHub) into <root>/mmaudio/code."""
    code_dir = os.path.join(root, model["id"], "code")
    if os.path.exists(os.path.join(code_dir, "mmaudio", "__init__.py")):
        return code_dir
    commit = model["codeCommit"]
    url = "%s/archive/%s.zip" % (model["codeRepository"], commit)
    archive = os.path.join(root, "tmp", "%s-%s.zip" % (model["id"], commit[:12]))
    send({"type": "progress", "stage": "install", "message": "Downloading MMAudio code " + commit[:12]})
    urllib.request.urlretrieve(url, archive)
    extract = os.path.join(root, "tmp", "%s-%s" % (model["id"], commit[:12]))
    with zipfile.ZipFile(archive) as handle:
        handle.extractall(extract)
    inner = os.path.join(extract, os.listdir(extract)[0])
    shutil.move(inner, code_dir)
    return code_dir


def command_install(args, catalog):
    model = require_model(catalog, args.model)
    root = args.root
    folder = env_dir(root, model["id"])
    python = env_python(root, model["id"])
    env = model_env(root, model["id"])
    os.makedirs(os.path.join(root, "envs"), exist_ok=True)
    started = time.time()
    if not os.path.exists(python):
        send({"type": "progress", "stage": "install", "percent": 2, "message": "Creating the %s Python environment" % model["title"]})
        code, _ = run_streaming([args.python, "-m", "venv", folder], env, lambda p: send(p))
        if code != 0 or not os.path.exists(python):
            raise CliError("Could not create the Python environment at %s (base Python: %s)." % (folder, args.python))
    send({"type": "progress", "stage": "install", "percent": 5, "message": "Updating pip"})
    run_streaming([python, "-m", "pip", "install", "--disable-pip-version-check", "--upgrade", "pip", "wheel"], env, lambda p: None)
    counter = {"lines": 0}

    def on_pip(payload):
        message = describe_pip(payload.get("message", "")) if payload.get("type") == "log" else None
        counter["lines"] += 1
        if message:
            send({"type": "progress", "stage": "install", "percent": min(90, 5 + counter["lines"] // 4), "message": message})
        if payload.get("type") == "log" and re.search(r"ERROR|error:", payload.get("message", "")):
            send(payload)

    code, _ = run_streaming([python, "-m", "pip", "install", "--disable-pip-version-check", "-r", requirements_path(model)], env, on_pip)
    if code != 0:
        raise CliError("pip could not install the %s packages (see the log above)." % model["title"])
    for package in model.get("noDepsPackages", []):
        code, _ = run_streaming([python, "-m", "pip", "install", "--disable-pip-version-check", "--no-deps", package], env, on_pip)
        if code != 0:
            raise CliError("pip could not install %s." % package)
    if model["id"] == "mmaudio":
        fetch_code_archive(root, model)
    send({"type": "progress", "stage": "install", "percent": 95, "message": "Checking the environment"})
    code, last = run_streaming([python, "-u", WORKER_PATH, "check", "--model", model["id"]], env, lambda p: send(p) if p.get("type") != "log" else None)
    if code != 0:
        raise CliError("The %s environment was installed but its check failed: %s" % (model["title"], last.get("error", "see log")))
    with open(ready_marker(root, model["id"]), "w", encoding="utf-8") as handle:
        json.dump({"requirements": requirements_fingerprint(model), "installedAt": utc_now(), "check": last.get("check", {})}, handle, indent=2)
    send({"type": "result", "installed": model["id"], "environment": folder, "seconds": round(time.time() - started),
          "check": last.get("check", {})})
    return 0


# ---------------------------------------------------------------- download

def manifest_path(root):
    return os.path.join(root, "MANIFEST.md")


def append_manifest(root, model, rows):
    path = manifest_path(root)
    existing = open(path, "r", encoding="utf-8").read() if os.path.exists(path) else (
        "# Audio model files (G:\\COMFY_MODELS\\models\\audio)\n\nWritten by Voicy sound effects (`sound_effects_cli.py download`). "
        "One row per downloaded model file. Licences: see the model column and docs/SOUND_EFFECTS.md in Voicy.\n\n"
        "| UTC | Model | File (below this folder) | Source URL | Bytes | sha256 |\n| --- | --- | --- | --- | --- | --- |\n")
    lines = []
    for row in rows:
        if row["sha256"] in existing:
            continue
        lines.append("| %s | %s | %s | %s | %d | %s |" % (utc_now(), model["id"], row["path"], row["url"], row["bytes"], row["sha256"]))
    if lines:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(existing + "\n".join(lines) + "\n")


def download_url(url, target, expected_md5, label):
    os.makedirs(os.path.dirname(target), exist_ok=True)
    if os.path.exists(target) and expected_md5 and file_digest(target, "md5") == expected_md5:
        send({"type": "progress", "stage": "download", "message": "%s already present" % label})
        return
    partial = target + ".part"
    offset = os.path.getsize(partial) if os.path.exists(partial) else 0
    request = urllib.request.Request(url, headers={"Range": "bytes=%d-" % offset} if offset else {})
    with urllib.request.urlopen(request, timeout=60) as response:
        if offset and response.status != 206:
            offset = 0
        total = int(response.headers.get("Content-Length", "0")) + offset
        done = offset
        last = 0.0
        with open(partial, "ab" if offset else "wb") as handle:
            while True:
                block = response.read(4 * 1024 * 1024)
                if not block:
                    break
                handle.write(block)
                done += len(block)
                if time.time() - last > 2:
                    last = time.time()
                    percent = round(100 * done / total, 1) if total else None
                    send({"type": "progress", "stage": "download", "file": label, "bytes": done, "total": total,
                          "percent": percent, "message": "Downloading %s %.0f / %.0f MB" % (label, done / 1e6, total / 1e6)})
    if expected_md5 and file_digest(partial, "md5") != expected_md5:
        raise CliError("%s did not match its published md5; the partial file was kept for inspection: %s" % (label, partial))
    os.replace(partial, target)


def command_download(args, catalog):
    model = require_model(catalog, args.model)
    root = args.root
    python = require_environment(root, model)
    rows = []
    for item in model.get("files", []):
        target = os.path.join(root, item["path"])
        download_url(item["url"], target, item.get("md5"), os.path.basename(target))
        rows.append({"path": item["path"], "url": item["url"], "bytes": os.path.getsize(target), "sha256": file_digest(target)})
    env = model_env(root, model["id"])
    gated = {}

    def on_line(payload):
        if payload.get("type") == "error" and payload.get("code") == "gated":
            gated.update(payload)
        if payload.get("type") != "log":
            send(payload)

    code, last = run_streaming([python, "-u", WORKER_PATH, "download", "--model", model["id"]], env, on_line)
    if gated:
        with open(os.path.join(root, model["id"], "gated.json"), "w", encoding="utf-8") as handle:
            json.dump({"checkedAt": utc_now(), "message": gated.get("error")}, handle, indent=2)
        raise CliError(gated.get("error", "Gated model"), "gated", EXIT_GATED)
    if code != 0:
        raise CliError(last.get("error", "The model download failed."))
    rows.extend(last.get("files", []))
    missing = missing_model_files(root, model, rows)
    if missing:
        raise CliError("%s download is incomplete. Missing or damaged files: %s. Run Download again."
                       % (model["title"], ", ".join(missing)), "missing-weights", EXIT_NOT_INSTALLED)
    append_manifest(root, model, rows)
    with open(os.path.join(root, model["id"], "weights-ready.json"), "w", encoding="utf-8") as handle:
        json.dump({"downloadedAt": utc_now(), "files": rows}, handle, indent=2)
    gated_note = os.path.join(root, model["id"], "gated.json")
    if os.path.exists(gated_note):
        os.replace(gated_note, gated_note + ".resolved")
    send({"type": "result", "downloaded": model["id"], "files": rows})
    return 0


# ---------------------------------------------------------------- generation

def safe_name(text):
    return re.sub(r"[^A-Za-z0-9._-]+", "-", text).strip("-")[:80] or "sound"


def stable_seed(text):
    return int(hashlib.sha256(text.encode("utf-8")).hexdigest()[:7], 16)


def clip_seconds(model, requested):
    return max(float(model["minSeconds"]), min(float(model["maxSeconds"]), float(requested)))


def prompt_for(sound, model_id):
    prompts = sound.get("prompts") or {}
    family = {"mmaudio": "mmaudio", "audiogen": "audiogen", "stable-audio-open": "stableAudioOpen"}[model_id]
    return prompts.get(family) or prompts.get(model_id) or prompts.get("default") or sound.get("prompt") or ""


def build_batch_clips(sounds, model, out_root, variations_override, fmt, base_seed):
    clips = []
    for sound in sounds:
        prompt = prompt_for(sound, model["id"])
        if not prompt:
            continue
        variations = int(variations_override or sound.get("variations") or 2)
        seconds = clip_seconds(model, sound.get("generateSeconds") or sound.get("durationSeconds") or model["defaultSeconds"])
        folder = os.path.join(out_root, model["id"], safe_name(sound["id"]))
        for index in range(1, variations + 1):
            clips.append({
                "soundId": sound["id"],
                "prompt": prompt,
                "negativePrompt": sound.get("negativePrompt", "") if model["supportsNegativePrompt"] else "",
                "seconds": seconds,
                "seed": (base_seed + stable_seed(sound["id"]) + index * 7919) % 2147483647,
                "variation": index,
                "output": os.path.join(folder, "%s__v%d.%s" % (safe_name(sound["id"]), index, fmt)),
                "extra": {k: sound[k] for k in ("category", "loop", "priority", "durationSeconds") if k in sound},
            })
    return clips


def clip_done(clip):
    return os.path.exists(clip["output"]) and os.path.exists(os.path.splitext(clip["output"])[0] + ".json")


def run_generation(args, model, clips, label):
    root = args.root
    python = require_environment(root, model)
    status = model_status(root, model)
    if not status["weightsReady"]:
        if status["state"] == "gated":
            raise CliError("%s is gated on Hugging Face and its files are not on this PC yet. The owner must accept its licence "
                           "and log in (see docs/SOUND_EFFECTS.md), then run download." % model["title"], "gated", EXIT_GATED)
        raise CliError("%s needs a download or repair before generating. Missing or damaged files: %s. "
                       "Run `download --model %s`." % (model["title"], ", ".join(status["missingFiles"]), model["id"]),
                       "not-installed", EXIT_NOT_INSTALLED)
    pending = [clip for clip in clips if not clip_done(clip)]
    skipped = len(clips) - len(pending)
    if args.max_clips:
        pending = pending[: args.max_clips]
    send({"type": "progress", "stage": "plan", "message": "%s: %d clips to make, %d already done" % (model["title"], len(pending), skipped),
          "total": len(pending), "skipped": skipped})
    if not pending:
        send({"type": "result", "model": model["id"], "made": [], "skipped": skipped})
        return 0
    if not args.no_preflight:
        wait_until_ready(args)
    jobs_dir = os.path.join(root, "tmp")
    os.makedirs(jobs_dir, exist_ok=True)
    jobs_path = os.path.join(jobs_dir, "jobs-%s-%d.json" % (model["id"], int(time.time() * 1000)))
    with open(jobs_path, "w", encoding="utf-8") as handle:
        json.dump({"model": model["id"], "format": args.format, "precision": args.precision, "steps": args.steps,
                   "cfg": args.cfg, "label": label, "clips": pending}, handle, ensure_ascii=False, indent=1)
    watchdog = Watchdog(args)
    before = health_snapshot("before " + label)
    made = []

    def on_line(payload):
        if payload.get("type") == "progress" and payload.get("stage") == "generate":
            watchdog.loading = False
        if payload.get("type") == "clip":
            made.append(payload)
        if payload.get("type") != "log" or args.verbose:
            send(payload)
        if payload.get("type") == "error" and payload.get("code") == "cuda":
            watchdog.trip(payload.get("error", "CUDA error"))

    cwd = os.path.join(root, model["id"])
    os.makedirs(cwd, exist_ok=True)
    code, last = run_streaming([python, "-u", WORKER_PATH, "generate", "--jobs", jobs_path], model_env(root, model["id"]), on_line,
                               cwd=cwd, watchdog=watchdog)
    time.sleep(3)
    after = health_snapshot("after " + label)
    peaks = dict(watchdog.peak)
    resets = driver_reset_count(watchdog.started) if not args.no_watchdog else 0
    summary = {"type": "result", "model": model["id"], "made": [m.get("output") for m in made], "skipped": skipped,
               "requested": len(pending), "exitCode": code, "watchdog": watchdog.reason or "", "peaks": peaks,
               "driverResetsDuringRun": resets, "before": before["gpu"], "after": after["gpu"]}
    if watchdog.reason:
        send(summary)
        raise CliError("Stopped by the GPU watchdog: " + watchdog.reason, "watchdog", EXIT_WATCHDOG)
    if resets > 0:
        send(summary)
        raise CliError("A GPU driver reset (nvlddmkm 153) was logged during the run.", "watchdog", EXIT_WATCHDOG)
    if code != 0:
        send(summary)
        error_code = last.get("code", "error")
        raise CliError(last.get("error", "The %s worker failed (exit %s)." % (model["title"], code)), error_code,
                       EXIT_GATED if error_code == "gated" else EXIT_ERROR)
    send(summary)
    return 0


def command_generate(args, catalog):
    model = require_model(catalog, args.model)
    if not args.prompt.strip():
        raise CliError("Enter a prompt.", "args", EXIT_ARGS)
    name = safe_name(args.name or args.prompt[:40])
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    seed = args.seed if args.seed is not None else stable_seed(args.prompt + stamp)
    clips = []
    for index in range(1, args.variations + 1):
        clips.append({
            "soundId": name,
            "prompt": args.prompt.strip(),
            "negativePrompt": args.negative.strip() if model["supportsNegativePrompt"] else "",
            "seconds": clip_seconds(model, args.duration or model["defaultSeconds"]),
            "seed": seed + index - 1,
            "variation": index,
            "output": os.path.join(args.out, model["id"], "%s_%s__v%d.%s" % (name, stamp, index, args.format)),
            "extra": {},
        })
    return run_generation(args, model, clips, "generate %s" % name)


def read_sound_list(path):
    with open(path, "r", encoding="utf-8") as handle:
        data = json.load(handle)
    sounds = data.get("sounds") if isinstance(data, dict) else data
    if not isinstance(sounds, list):
        raise CliError("The list file has no `sounds` array.", "args", EXIT_ARGS)
    valid = []
    for row in sounds:
        if isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"].strip():
            valid.append(row)
        else:
            send({"type": "log", "message": "Skipped a list row without an id: %r" % (row,)})
    return valid


def command_batch(args, catalog):
    sounds = read_sound_list(args.list)
    if args.ids:
        wanted = set(i.strip() for i in args.ids.split(",") if i.strip())
        sounds = [s for s in sounds if s["id"] in wanted]
    if args.priority:
        wanted = set(p.strip() for p in args.priority.split(","))
        sounds = [s for s in sounds if s.get("priority", "P1") in wanted]
    if args.category:
        wanted = set(c.strip() for c in args.category.split(","))
        sounds = [s for s in sounds if s.get("category") in wanted]
    exit_code = 0
    for model_id in [m.strip() for m in args.model.split(",") if m.strip()]:
        model = require_model(catalog, model_id)
        clips = build_batch_clips(sounds, model, args.out, args.variations, args.format, args.seed or 0)
        exit_code = run_generation(args, model, clips, "batch %s (%d sounds)" % (os.path.basename(args.list), len(sounds)))
    return exit_code


# ---------------------------------------------------------------- plumbing

def require_model(catalog, model_id):
    if model_id not in catalog:
        raise CliError("Unknown model %r. Choose one of: %s" % (model_id, ", ".join(catalog)), "args", EXIT_ARGS)
    return catalog[model_id]


def require_environment(root, model):
    python = env_python(root, model["id"])
    if not os.path.exists(python) or not os.path.exists(ready_marker(root, model["id"])):
        raise CliError("%s is not installed: run `install --model %s` (or press Install in Voicy)." % (model["title"], model["id"]),
                       "not-installed", EXIT_NOT_INSTALLED)
    return python


def build_parser():
    parser = argparse.ArgumentParser(description="Voicy sound effects (MMAudio, AudioGen, Stable Audio Open)")
    sub = parser.add_subparsers(dest="command", required=True)

    def common(p):
        p.add_argument("--root", default=default_root(), help="models root (default G:\\COMFY_MODELS\\models\\audio when present)")
        p.add_argument("--verbose", action="store_true")

    def generation(p):
        p.add_argument("--format", choices=["wav", "flac"], default="wav")
        p.add_argument("--precision", choices=["auto", "bf16", "fp16", "fp32"], default="auto")
        p.add_argument("--steps", type=int, default=0, help="sampler steps (0 = model default)")
        p.add_argument("--cfg", type=float, default=0.0, help="guidance strength (0 = model default)")
        p.add_argument("--max-clips", type=int, default=0, help="stop after this many new clips (resume later)")
        p.add_argument("--no-preflight", action="store_true")
        p.add_argument("--wait-ready", type=float, default=0, help="seconds to wait for a free, cool GPU")
        p.add_argument("--max-start-vram-gb", type=float, default=4)
        p.add_argument("--max-start-temp", type=float, default=60)
        p.add_argument("--min-start-ram-gb", type=float, default=16)
        p.add_argument("--no-watchdog", action="store_true")
        p.add_argument("--max-vram-gb", type=float, default=16)
        p.add_argument("--max-temp", type=float, default=83)
        p.add_argument("--min-free-ram-gb", type=float, default=10)
        p.add_argument("--min-free-ram-gb-loading", type=float, default=6,
                       help="free-RAM floor while the weights load (they pass through RAM once); --min-free-ram-gb applies afterwards")

    p = sub.add_parser("status"); common(p)
    p = sub.add_parser("install"); common(p); p.add_argument("--model", required=True)
    p.add_argument("--python", default=sys.executable, help="base Python 3.10/3.11 used to create the environment")
    p = sub.add_parser("download"); common(p); p.add_argument("--model", required=True)
    p = sub.add_parser("generate"); common(p); generation(p)
    p.add_argument("--model", required=True); p.add_argument("--prompt", required=True); p.add_argument("--negative", default="")
    p.add_argument("--duration", type=float, default=0); p.add_argument("--seed", type=int); p.add_argument("--variations", type=int, default=1)
    p.add_argument("--out", required=True); p.add_argument("--name", default="")
    p = sub.add_parser("batch"); common(p); generation(p)
    p.add_argument("--list", required=True); p.add_argument("--model", required=True, help="one id or a comma list")
    p.add_argument("--out", required=True); p.add_argument("--ids", default=""); p.add_argument("--priority", default="")
    p.add_argument("--category", default=""); p.add_argument("--variations", type=int, default=0); p.add_argument("--seed", type=int, default=0)
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    catalog = load_catalog()
    handlers = {"status": command_status, "install": command_install, "download": command_download,
                "generate": command_generate, "batch": command_batch}
    try:
        return handlers[args.command](args, catalog)
    except CliError as error:
        send({"type": "error", "code": error.code, "error": str(error)})
        return error.exit_code
    except KeyboardInterrupt:
        send({"type": "error", "code": "cancelled", "error": "Cancelled"})
        return EXIT_ERROR
    except Exception as error:  # last resort: report, never hang
        send({"type": "error", "code": "error", "error": "%s: %s" % (type(error).__name__, error)})
        return EXIT_ERROR


if __name__ == "__main__":
    sys.exit(main())
