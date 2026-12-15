"""Version-aware model downloads. Standard library only; does not execute downloaded code.

Immutable snapshots, verified Hub file digests, atomic activation, and retained previous
versions keep a cancelled/failed download from replacing the working model.
"""
import argparse
import datetime
import fnmatch
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

HERE = Path(__file__).resolve().parent
API = "https://huggingface.co/api/models/"


def emit(kind, **values):
    print("VOICY_JSON:" + json.dumps({"type": kind, **values}), flush=True)


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def read_json(path, fallback):
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return fallback


def save(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        temporary.write_text(json.dumps(data, indent=2), encoding="utf-8")
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def safe_name(name):
    if not isinstance(name, str) or not name or "\\" in name or ":" in name or "\0" in name:
        raise ValueError("Invalid repository file path")
    path = PurePosixPath(name)
    if path.is_absolute() or any(part in ("", ".", "..") for part in name.split("/")):
        raise ValueError("Unsafe repository file path")
    return name


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, url):
        if urllib.parse.urlparse(url).scheme != "https":
            raise RuntimeError("Refusing an insecure model download redirect")
        next_request = super().redirect_request(request, fp, code, message, headers, url)
        if next_request and urllib.parse.urlparse(request.full_url).netloc != urllib.parse.urlparse(url).netloc:
            next_request.remove_header("Authorization")
        return next_request


def open_url(url, token=None, extra_headers=None):
    headers = {"User-Agent": "Voicy-model-repositories/1", **(extra_headers or {})}
    if token and urllib.parse.urlparse(url).hostname == "huggingface.co":
        headers["Authorization"] = "Bearer " + token
    request = urllib.request.Request(url, headers=headers)
    try:
        return urllib.request.build_opener(SafeRedirect()).open(request, timeout=30)
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            message = "Source access was refused. Check your Hugging Face access and saved read token." if urllib.parse.urlparse(url).hostname == "huggingface.co" else "GitHub refused the metadata request. Its API rate limit may have been reached; try later."
            raise RuntimeError(message) from None
        if error.code == 429:
            raise RuntimeError("The source rate limit was reached. Try checking again later.") from None
        raise RuntimeError(f"Source returned HTTP {error.code}.") from None


def remote_info(definition, revision="main", token=None, cache=None):
    key = (definition["repository"], revision)
    if cache is not None and key in cache:
        return cache[key]
    repo = urllib.parse.quote(definition["repository"], safe="/")
    with open_url(API + repo + "/revision/" + revision + "?blobs=true", token) as response:
        data = json.load(response)
    if not re.fullmatch(r"[a-f0-9]{40}", str(data.get("sha", ""))):
        raise RuntimeError("The source returned no immutable revision.")
    if cache is not None:
        cache[key] = data
    return data


def select_files(definition, data):
    files = []
    for row in data.get("siblings", []):
        name = row.get("rfilename", "")
        if not any(fnmatch.fnmatchcase(name, pattern) for pattern in definition["files"]):
            continue
        safe_name(name)
        # Model repository code is never downloaded by this updater.
        if name.endswith((".py", ".dll", ".exe", ".pyd", ".so", ".sh", ".bat")):
            raise RuntimeError("This revision requires executable files and needs an integration update.")
        lfs = row.get("lfs") or {}
        digest = lfs.get("sha256") or row.get("blobId", "")
        size = row.get("size")
        if not isinstance(size, int) or size <= 0 or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", digest):
            raise RuntimeError(f"No verifiable checksum or size for {name}.")
        files.append({"name": name, "size": size, "hash": digest})
    names = {file["name"] for file in files}
    for required in definition["required"]:
        if required not in names:
            raise RuntimeError(f"The source no longer contains {required}; a compatible integration update is needed.")
    if not files:
        raise RuntimeError("The source returned no supported model files.")
    return sorted(files, key=lambda row: row["name"])


def fingerprint(files):
    return hashlib.sha256(json.dumps([{key: file[key] for key in ("name", "size", "hash")} for file in files], sort_keys=True).encode()).hexdigest()


def hash_file(path, size):
    sha256, sha1, git_blob = hashlib.sha256(), hashlib.sha1(), hashlib.sha1()
    git_blob.update(f"blob {size}\0".encode())
    with Path(path).open("rb") as file:
        for chunk in iter(lambda: file.read(4 * 1024 * 1024), b""):
            sha256.update(chunk)
            sha1.update(chunk)
            git_blob.update(chunk)
    return {"sha256": sha256.hexdigest(), "sha1": sha1.hexdigest(), "git": git_blob.hexdigest()}


def complete(version, required=None):
    if not version:
        return False
    try:
        directory = Path(version["path"])
        files = version.get("files", [])
        if files:
            return all((directory / safe_name(file["name"])).is_file() and
                (directory / file["name"]).stat().st_size == file["size"] and
                ("mtimeNs" not in file or (directory / file["name"]).stat().st_mtime_ns == file["mtimeNs"]) for file in files)
        return bool(required) and all((directory / name).is_file() and (directory / name).stat().st_size > 0 for name in required)
    except (OSError, KeyError, ValueError, TypeError):
        return False


def discover(definition, context):
    mode, repo = definition["cache"], definition["repository"]
    if mode == "character":
        directory = Path(context.get('characterRoot', r'G:\COMFY_MODELS\models\ComfyUI'))
        manifest = read_json(directory / 'voicy-character-replacement.json', {})
        records = [row for row in manifest.get('models', {}).values() if row.get('repository') == repo]
        if not records or len({row.get('revision') for row in records}) != 1:
            return None
        files = [{'name': row['destination'], 'size': row['size'], 'hash': row['hash'],
                  'mtimeNs': row['mtimeNs']} for row in records]
        candidate = {'path': str(directory), 'revision': records[0]['revision'], 'files': files, 'managed': False}
        return candidate if complete(candidate) else None
    elif mode == "facefusion":
        directory = Path(context["faceRoot"]) / "facefusion" / "3.9.2" / ".assets" / "models"
    elif mode == "mmaudio":
        directory = Path(context["soundRoot"]) / "mmaudio"
    elif mode == "whisper":
        directory = Path(context["whisperRoot"])
    else:
        hub = Path(context["qwenHub"] if mode == "qwen" else context["defaultHub"])
        if mode == "sfx":
            hub = Path(context["soundRoot"]) / definition["id"] / "hf" / "hub"
        cache = hub / ("models--" + repo.replace("/", "--"))
        try:
            revision = definition.get("pinnedRevision") or (cache / "refs" / "main").read_text().strip()
            if re.fullmatch(r"[0-9a-f]{40}", revision):
                candidate = {"path": str(cache / "snapshots" / revision), "revision": revision, "managed": False}
                if complete(candidate, definition["required"]):
                    return candidate
        except OSError:
            pass
        return None
    candidate = {"path": str(directory), "managed": False}
    return candidate if complete(candidate, definition["required"]) else None


def current_version(definition, state, context):
    active = state.get("active", {}).get(definition["id"])
    if active:
        # A broken selected version is an error, never a silent fallback to an unrelated cache.
        return active, complete(active)
    detected = discover(definition, context)
    remembered = state.get("detected", {}).get(definition["id"])
    if detected and remembered and detected["path"] == remembered["path"] and complete(remembered):
        if detected.get("revision") == remembered.get("revision") or not detected.get("revision"):
            return remembered, True
    return detected, bool(detected)


def row_for(definition, state, context):
    model_id = definition["id"]
    check = state.get("checks", {}).get(model_id, {})
    provider = definition.get("provider", "huggingface")
    current, installed = current_version(definition, state, context) if provider != "github" else ({"revision": definition["version"], "path": context["faceRoot"]}, (Path(context["faceRoot"]) / "facefusion" / definition["version"] / "facefusion.py").is_file())
    previous = state.get("previous", {}).get(model_id)
    latest = check.get("revision")
    status = "unchecked" if installed else "not-installed"
    if latest and installed:
        if current.get("revision") == latest or (current.get("fingerprint") and current["fingerprint"] == check.get("fingerprint")):
            status = "current"
        elif current.get("revision") or current.get("fingerprint"):
            status = "update-available"
        else:
            status = "unknown"
    error = check.get("error")
    if state.get("active", {}).get(model_id) and not installed:
        error = "The selected snapshot is incomplete. Repair it or roll back."
    if error:
        status = "error"
    return {"id": model_id, "title": definition["title"], "domain": definition["domain"], "repository": definition["repository"],
        "provider": provider, "sourceUrl": ("https://github.com/" if provider == "github" else "https://huggingface.co/") + definition["repository"],
        "state": status, "installed": installed, "current": current, "latestRevision": latest,
        "latestModified": check.get("modified"), "checkedAt": check.get("checkedAt"), "totalBytes": check.get("totalBytes"),
        "changedFiles": check.get("changedFiles"), "error": error, "note": definition.get("note"),
        "canUpdate": definition.get("policy") != "monitor", "canRollback": complete(previous, definition.get("required")),
        "rollbackRevision": (previous or {}).get("revision")}


def check_one(definition, state, context, token, cache):
    model_id = definition["id"]
    emit("progress", message="Checking " + definition["title"])
    previous_check = state.setdefault("checks", {}).get(model_id, {})
    try:
        if definition.get("provider") == "github":
            with open_url("https://api.github.com/repos/" + definition["repository"] + "/tags?per_page=100") as response:
                data = json.load(response)
            tags = [str(tag["name"]).removeprefix("v") for tag in data if re.fullmatch(r"v?[0-9]+\.[0-9]+\.[0-9]+", str(tag.get("name", "")))]
            if not tags:
                raise RuntimeError("The source returned no supported release tags.")
            revision = max(tags, key=lambda version: tuple(int(part) for part in version.split(".")))
            check = {"revision": revision}
        else:
            data = remote_info(definition, token=token, cache=cache)
            files = select_files(definition, data)
            check = {"revision": data["sha"], "modified": data.get("lastModified"), "files": files,
                "fingerprint": fingerprint(files), "totalBytes": sum(file["size"] for file in files)}
            current, installed = current_version(definition, state, context)
            if installed:
                old_files = current.get("files", [])
                if not old_files and current.get("revision"):
                    old_data = data if data["sha"] == current["revision"] else remote_info(definition, current["revision"], token, cache)
                    old_files = select_files(definition, old_data)
                    old_files = [file for file in old_files if (Path(current["path"]) / file["name"]).is_file()]
                    if not complete({**current, "files": old_files}):
                        raise RuntimeError("The local cache contains truncated files. Download a verified revision to repair it.")
                    old_files = [{**file, "mtimeNs": (Path(current["path"]) / file["name"]).stat().st_mtime_ns} for file in old_files]
                    current = {**current, "files": old_files, "fingerprint": fingerprint(old_files)}
                    state.setdefault("detected", {})[model_id] = current
                elif not old_files:
                    # Direct ONNX/GGML/checkpoint files have no revision marker. Verify before identifying them.
                    verified = []
                    for remote in files:
                        path = Path(current["path"]) / remote["name"]
                        if not path.is_file():
                            continue
                        size = path.stat().st_size
                        hashes = hash_file(path, size)
                        verified.append({"name": remote["name"], "size": size,
                            "hash": hashes["sha256"] if len(remote["hash"]) == 64 else hashes["git"], "sha1": hashes["sha1"],
                            "mtimeNs": path.stat().st_mtime_ns})
                    current = {**current, "files": verified, "fingerprint": fingerprint(verified)}
                    if current["fingerprint"] == check["fingerprint"]:
                        current["revision"] = data["sha"]
                    state.setdefault("detected", {})[model_id] = current
                    old_files = verified
                before = {file["name"]: file["hash"] for file in old_files}
                check["changedFiles"] = 0 if current.get("revision") == data["sha"] else sum(before.get(file["name"]) != file["hash"] for file in files)
        state["checks"][model_id] = {**check, "checkedAt": now()}
    except Exception as error:
        state["checks"][model_id] = {**previous_check, "checkedAt": now(), "error": str(error)}


def download_file(repo, revision, file, destination, token, progress):
    url = f"https://huggingface.co/{repo}/resolve/{revision}/" + urllib.parse.quote(file["name"], safe="/")
    temporary = destination.with_name(destination.name + ".part")
    destination.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(3):
        offset = temporary.stat().st_size if temporary.exists() else 0
        if offset > file["size"]:
            temporary.unlink()
            offset = 0
        try:
            if offset < file["size"]:
                with open_url(url, token, {"Range": f"bytes={offset}-"} if offset else None) as response:
                    if offset and response.status != 206:
                        offset = 0
                    if response.status == 206 and not response.headers.get("Content-Range", "").startswith(f"bytes {offset}-"):
                        raise RuntimeError("The source returned an invalid resume range.")
                    with temporary.open("ab" if offset else "wb") as handle:
                        last = 0
                        received = offset
                        while True:
                            block = response.read(1024 * 1024)
                            if not block:
                                break
                            handle.write(block)
                            received += len(block)
                            if received > file["size"]:
                                raise RuntimeError("The download exceeded the source's declared size.")
                            if time.monotonic() - last > 0.5:
                                progress(received)
                                last = time.monotonic()
            if temporary.stat().st_size != file["size"]:
                raise RuntimeError("The download was truncated.")
            hashes = hash_file(temporary, file["size"])
            actual = hashes["sha256"] if len(file["hash"]) == 64 else hashes["git"]
            if actual != file["hash"]:
                temporary.unlink()
                raise RuntimeError("The downloaded file failed checksum verification.")
            os.replace(temporary, destination)
            return hashes["sha1"]
        except Exception:
            if attempt == 2:
                raise
            time.sleep(1)


def update_one(definition, state, context, manifest, token, expected_revision):
    if definition.get("policy") == "monitor":
        raise RuntimeError("This source requires a compatible Voicy integration update.")
    if not re.fullmatch(r"[a-f0-9]{40}", str(expected_revision)):
        raise RuntimeError("Check this source before downloading a revision.")
    # Pin the revision reviewed in the UI even if main changes during the download.
    data = remote_info(definition, expected_revision, token)
    files = select_files(definition, data)
    model_id = definition["id"]
    directory = Path(state["root"]) / model_id / "snapshots" / data["sha"]
    current, _ = current_version(definition, state, context)
    total = sum(file["size"] for file in files)
    available = shutil.disk_usage(Path(state["root"]).anchor).free
    if available < total + 128 * 1024 * 1024:
        raise RuntimeError("Not enough free space for this snapshot and its retained previous version.")
    done = 0
    verified = []
    previous_files = {file["name"]: file for file in (current or {}).get("files", [])}
    for file in files:
        destination = directory / file["name"]
        old = previous_files.get(file["name"])
        source = Path(current["path"]) / file["name"] if current else None
        sha1 = None
        if destination.is_file() and destination.stat().st_size == file["size"]:
            hashes = hash_file(destination, file["size"])
            if (hashes["sha256"] if len(file["hash"]) == 64 else hashes["git"]) == file["hash"]:
                sha1 = hashes["sha1"]
        if sha1 is None and old and old["hash"] == file["hash"] and source and source.is_file() and source.stat().st_size == file["size"]:
            destination.parent.mkdir(parents=True, exist_ok=True)
            if source.resolve() != destination.resolve():
                destination.unlink(missing_ok=True)
                try:
                    os.link(source.resolve(), destination)
                except OSError:
                    shutil.copyfile(source, destination)
            hashes = hash_file(destination, file["size"])
            if (hashes["sha256"] if len(file["hash"]) == 64 else hashes["git"]) == file["hash"]:
                sha1 = hashes["sha1"]
            else:
                destination.unlink(missing_ok=True)
        if sha1 is None:
            emit("progress", message="Downloading " + file["name"], percent=100 * done / total)
            sha1 = download_file(definition["repository"], data["sha"], file, destination, token,
                lambda received: emit("progress", message="Downloading " + file["name"], percent=min(99, 100 * (done + received) / total)))
        verified.append({**file, "sha1": sha1, "mtimeNs": destination.stat().st_mtime_ns})
        done += file["size"]
    selected = {"revision": data["sha"], "path": str(directory), "files": verified, "fingerprint": fingerprint(files), "managed": True}
    if not complete(selected):
        raise RuntimeError("Snapshot verification failed; the previous selection is unchanged.")
    # Last durable step: downloads and verification succeeded before the active pointer changes.
    if current and current.get("path") != selected["path"]:
        state.setdefault("previous", {})[model_id] = current
    state.setdefault("active", {})[model_id] = selected
    state.setdefault("checks", {})[model_id] = {"revision": data["sha"], "modified": data.get("lastModified"),
        "fingerprint": selected["fingerprint"], "totalBytes": total, "checkedAt": now(), "changedFiles": 0}
    save(manifest, state)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["list", "check", "update", "rollback"])
    parser.add_argument("--request", required=True)
    parser.add_argument("--id")
    parser.add_argument("--revision")
    args = parser.parse_args()
    context = read_json(args.request, {})
    manifest = context["manifest"]
    state = read_json(manifest, {"root": context["root"], "active": {}, "previous": {}, "checks": {}})
    definitions = read_json(HERE / "model-repositories.json", {})["models"] + context.get("whisper", [])
    matches = [definition for definition in definitions if not args.id or definition["id"] == args.id]
    if not matches:
        raise RuntimeError("Unknown model repository.")
    token = os.environ.get("VOICY_MODEL_REPO_TOKEN")
    if args.command == "check":
        cache = {}
        for definition in matches:
            check_one(definition, state, context, token, cache)
            save(manifest, state)
    elif args.command == "update":
        if not args.id:
            raise RuntimeError("Choose one model to update.")
        update_one(matches[0], state, context, manifest, token, args.revision)
    elif args.command == "rollback":
        if not args.id:
            raise RuntimeError("Choose one model to roll back.")
        previous = state.get("previous", {}).get(args.id)
        if not complete(previous, matches[0]["required"]):
            raise RuntimeError("The previous version is unavailable or incomplete.")
        active = state.get("active", {}).get(args.id)
        state.setdefault("active", {})[args.id] = previous
        if active:
            state.setdefault("previous", {})[args.id] = active
        else:
            state.setdefault("previous", {}).pop(args.id, None)
        save(manifest, state)
    emit("result", library={"root": state["root"], "models": [row_for(definition, state, context) for definition in definitions]})


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        emit("error", error=str(error))
        sys.exit(1)
