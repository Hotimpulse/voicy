"""Install the pinned local Openjutsu dependencies; weights live on the model drive."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import concurrent.futures
import threading
import time
import urllib.parse
import contextlib
import hashlib

from model_repository_cli import emit as repository_emit, read_json, save, safe_name, open_url

HERE = Path(__file__).resolve().parent
CATALOG = read_json(HERE / 'character-replacement-models.json', {})
STATUS_PATH = None


def emit(kind, **values):
    repository_emit(kind, **values)
    if STATUS_PATH:
        state = 'error' if kind == 'error' else 'completed' if kind == 'result' else 'running'
        save(STATUS_PATH, {'state': state, 'message': values.get('error') or values.get('message') or 'Local setup complete',
                           'percent': values.get('percent'), 'updatedAt': time.time() * 1000})


@contextlib.contextmanager
def install_lock(directory):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    with (directory / '.voicy-character-install.lock').open('a+b') as handle:
        handle.seek(0, 2)
        if not handle.tell():
            handle.write(b'0')
            handle.flush()
        handle.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise RuntimeError('Another local H3 setup is running. Wait for it to finish before starting another.') from None
        try:
            yield
        finally:
            handle.seek(0)
            if os.name == 'nt':
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(handle, fcntl.LOCK_UN)


def model_status(directory):
    directory = Path(directory)
    manifest = read_json(directory / 'voicy-character-replacement.json', {})
    verified = manifest.get('models', {})
    result = []
    for model in CATALOG['models']:
        path = directory / safe_name(model['destination'])
        previous = verified.get(model['key'], {})
        stat = path.stat() if path.is_file() else None
        ready = bool(stat and stat.st_size == model['size'] and previous.get('hash') == model['hash']
                     and previous.get('mtimeNs') == stat.st_mtime_ns)
        result.append({'key': model['key'], 'title': model['title'], 'filename': model['destination'],
                       'bytes': model['size'], 'installed': ready, 'revision': model['revision'],
                       'sourceUrl': 'https://huggingface.co/' + model['repository']})
    return result


def command(args, **kwargs):
    subprocess.run(args, check=True, stdout=sys.stderr, stderr=sys.stderr, **kwargs)


def byte_progress(message, size):
    last = 0.0

    def report(completed):
        nonlocal last
        now = time.monotonic()
        if completed in (0, size) or now - last >= 1:
            emit('progress', message=message, percent=round(100 * completed / size, 1))
            last = now

    report(0)
    return report


def verify_model(path, model):
    progress = byte_progress('Checking SHA-256 for ' + model['title'], model['size'])
    digest, completed = hashlib.sha256(), 0
    with path.open('rb') as source:
        for data in iter(lambda: source.read(4 * 1024**2), b''):
            digest.update(data)
            completed += len(data)
            progress(completed)
    return completed == model['size'] and digest.hexdigest() == model['hash']


def parallel_download(model, destination):
    """Bounded parallel HTTP ranges, resumable per chunk; verify before replacing a weight."""
    chunks = destination.with_name(destination.name + '.chunks')
    chunks.mkdir(parents=True, exist_ok=True)
    size, block_size = model['size'], 32 * 1024**2
    endpoint = os.environ.get('VOICY_H3_DOWNLOAD_ENDPOINT', 'https://huggingface.co').rstrip('/')
    if endpoint not in {'https://huggingface.co', 'https://hf-mirror.com'}:
        raise RuntimeError('Unsupported public weight-download endpoint.')
    url = f"{endpoint}/{model['repository']}/resolve/{model['revision']}/" + urllib.parse.quote(model['name'], safe='/')
    count = (size + block_size - 1) // block_size
    received = [0] * count
    lock, last = threading.Lock(), [0.0]
    def transfer(index):
        start, end = index * block_size, min(size, (index + 1) * block_size) - 1
        path = chunks / str(index)
        expected = end - start + 1
        if path.is_file() and path.stat().st_size == expected:
            received[index] = expected
            return path
        for attempt in range(3):
            try:
                with open_url(url, extra_headers={'Range': f'bytes={start}-{end}'}) as response:
                    if response.status != 206 or not response.headers.get('Content-Range', '').startswith(f'bytes {start}-{end}/'):
                        raise RuntimeError('The model source did not honor the requested byte range.')
                    with path.open('wb') as handle:
                        received[index] = 0
                        while True:
                            data = response.read(1024**2)
                            if not data:
                                break
                            handle.write(data)
                            received[index] += len(data)
                            if received[index] > expected:
                                raise RuntimeError('Model source returned too many bytes.')
                            with lock:
                                if time.monotonic() - last[0] > 1:
                                    emit('progress', message='Downloading ' + model['title'], percent=round(100 * sum(received) / size, 1))
                                    last[0] = time.monotonic()
                if path.stat().st_size != expected:
                    raise RuntimeError('The model range download was truncated.')
                return path
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(1)
    workers = min(16, max(1, int(os.environ.get('VOICY_H3_DOWNLOAD_WORKERS', '6'))))
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        paths = list(pool.map(transfer, range(count)))
    staged = destination.with_name(destination.name + '.verified-part')
    progress = byte_progress('Assembling ' + model['title'], size)
    completed = 0
    with staged.open('wb') as output:
        for path in paths:
            with path.open('rb') as source:
                for data in iter(lambda: source.read(4 * 1024**2), b''):
                    output.write(data)
                    completed += len(data)
                    progress(completed)
    if not verify_model(staged, model):
        staged.unlink(missing_ok=True)
        cleanup_chunks(chunks, destination)
        raise RuntimeError('Model checksum verification failed: ' + model['title'])
    os.replace(staged, destination)
    cleanup_chunks(chunks, destination)


def cleanup_chunks(chunks, destination):
    # This directory is derived from one validated catalog filename, never a user-supplied cleanup path.
    if chunks.parent.resolve() != destination.parent.resolve() or not chunks.name.endswith('.safetensors.chunks'):
        raise RuntimeError('Unexpected download cleanup path.')
    shutil.rmtree(chunks)


def install(models, comfy, nodes_only=False):
    models, comfy = Path(models).resolve(), Path(comfy).resolve()
    if not (comfy / 'main.py').is_file():
        raise RuntimeError('Choose the existing ComfyUI folder containing main.py.')
    models.mkdir(parents=True, exist_ok=True)
    total = sum(row['size'] for row in CATALOG['models'] if not (models / row['destination']).is_file())
    if shutil.disk_usage(models).free < total + 1024**3:
        raise RuntimeError('Not enough space on the selected model drive.')
    manifest_path = models / 'voicy-character-replacement.json'
    manifest = read_json(manifest_path, {'models': {}})
    for model in ([] if nodes_only else CATALOG['models']):
        destination = models / safe_name(model['destination'])
        emit('progress', message='Verifying ' + model['title'])
        valid = destination.is_file() and destination.stat().st_size == model['size']
        if valid:
            valid = verify_model(destination, model)
        if not valid:
            emit('progress', message='Downloading ' + model['title'])
            parallel_download(model, destination)
        manifest.setdefault('models', {})[model['key']] = {
            **model, 'mtimeNs': destination.stat().st_mtime_ns}
        save(manifest_path, manifest)
    packs_root = models.parent.parent / 'custom_nodes' / 'voicy-character-replacement'
    packs_root.mkdir(parents=True, exist_ok=True)
    dependencies = set()
    for pack in CATALOG['packs']:
        emit('progress', message='Installing ' + pack['name'])
        target = packs_root / pack['name']
        if not target.exists():
            command(['git', 'clone', '--no-checkout', pack['repository'], str(target)])
            command(['git', '-C', str(target), 'checkout', '--detach', pack['revision']])
        head = subprocess.check_output(['git', '-C', str(target), 'rev-parse', 'HEAD'], text=True).strip()
        if head != pack['revision']:
            raise RuntimeError(pack['name'] + ' has another revision. Keep a separate pinned install for Voicy.')
        link = comfy / 'custom_nodes' / pack['name']
        if link.exists():
            if link.resolve() != target.resolve():
                # Never replace an independently managed node pack.
                raise RuntimeError(str(link) + ' is already installed elsewhere. Select a compatible ComfyUI setup.')
        elif os.name == 'nt':
            import _winapi
            _winapi.CreateJunction(str(target), str(link))
        else:
            link.symlink_to(target, target_is_directory=True)
        requirements = target / 'requirements.txt'
        if requirements.is_file():
            dependencies.update(line.strip() for line in requirements.read_text().splitlines()
                                if line.strip() and not line.startswith('#'))
    # Keep the existing CUDA/Torch installation and core numeric dependencies intact.
    constraints = packs_root / 'constraints.txt'
    versions = subprocess.check_output([sys.executable, '-m', 'pip', 'freeze'], text=True)
    constraints.write_text('\n'.join(line for line in versions.splitlines()
                                    if line.split('==')[0].lower() in {'torch', 'torchvision', 'torchaudio', 'numpy', 'pillow'}))
    # Both packs list OpenCV; use one provider rather than installing conflicting wheels.
    dependencies = {item for item in dependencies if not item.startswith('opencv-python')}
    dependencies.add('opencv-python-headless')
    emit('progress', message='Installing node dependencies in the existing ComfyUI environment')
    command([sys.executable, '-m', 'pip', 'install', '--constraint', str(constraints), *sorted(dependencies)])
    manifest['workflowRevision'] = CATALOG['workflowRevision']
    manifest['packs'] = CATALOG['packs']
    save(manifest_path, manifest)
    emit('progress', message='Local dependencies installed. Start or restart ComfyUI to load the nodes.')


def main():
    global STATUS_PATH
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=['status', 'install', 'nodes'])
    parser.add_argument('--models', required=True)
    parser.add_argument('--comfy')
    args = parser.parse_args()
    if args.command in ('install', 'nodes'):
        if not args.comfy:
            raise RuntimeError('Select the existing ComfyUI installation.')
        if args.command == 'install':
            with install_lock(args.models):
                STATUS_PATH = Path(args.models) / 'voicy-character-download.json'
                install(args.models, args.comfy)
        else:
            install(args.models, args.comfy, nodes_only=True)
    emit('result', models=model_status(args.models))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        emit('error', error=str(error))
        sys.exit(1)
