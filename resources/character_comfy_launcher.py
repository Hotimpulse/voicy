"""Own one ComfyUI process tree, cap Windows commit, and stop early on RAM pressure.

No Torch imports in the supervisor. Only its own Windows Job Object is terminated.
The 2 GiB reserve is a protection target, not a reservation against unrelated apps.
"""
import argparse
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import time
import uuid

GIB = 1024**3
RESERVE = 2 * GIB
STOP_THRESHOLD = RESERVE + 2 * GIB


def memory_status():
    class MemoryStatus(ctypes.Structure):
        _fields_ = [('length', wintypes.DWORD), ('load', wintypes.DWORD)] + [
            (name, ctypes.c_ulonglong) for name in
            ('total', 'available', 'commitTotal', 'commitAvailable', 'virtualTotal', 'virtualAvailable', 'extended')]
    status = MemoryStatus()
    status.length = ctypes.sizeof(status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        raise ctypes.WinError()
    return {'totalBytes': status.total, 'availableBytes': status.available,
            'commitAvailableBytes': status.commitAvailable}


def memory_budget(memory):
    budget = min(int(memory['totalBytes'] * .75), memory['availableBytes'] - STOP_THRESHOLD,
                 memory['commitAvailableBytes'] - STOP_THRESHOLD)
    if budget < 8 * GIB:
        raise RuntimeError('Not enough available RAM/commit to start protected ComfyUI. Close other large apps first.')
    return budget


def pressure_reason(memory):
    if min(memory['availableBytes'], memory['commitAvailableBytes']) <= STOP_THRESHOLD:
        return ('Stopped ComfyUI before RAM/commit headroom fell below 4 GiB, '
                'to protect the 2 GiB OS reserve. Completed clips were kept. Close other apps or use a shorter/lower-resolution clip.')
    return None


def save_status(path, values):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + '.' + uuid.uuid4().hex + '.tmp')
    try:
        temporary.write_text(json.dumps({**values, 'updatedAt': time.time() * 1000}, indent=2), encoding='utf-8')
        # Windows readers/virus scanners can briefly omit FILE_SHARE_DELETE. A heartbeat
        # collision must not tear down the guarded render process tree.
        for attempt in range(50):
            try:
                os.replace(temporary, path)
                break
            except PermissionError:
                if attempt == 49:
                    raise
                time.sleep(.01)
    finally:
        temporary.unlink(missing_ok=True)


class WindowsMemoryJob:
    """Enroll the lightweight supervisor first; every later child inherits the cap."""
    def __init__(self, budget):
        class BasicLimits(ctypes.Structure):
            _fields_ = [('processTime', ctypes.c_longlong), ('jobTime', ctypes.c_longlong),
                        ('flags', wintypes.DWORD), ('minWorkingSet', ctypes.c_size_t),
                        ('maxWorkingSet', ctypes.c_size_t), ('activeProcesses', wintypes.DWORD),
                        ('affinity', ctypes.c_size_t), ('priority', wintypes.DWORD), ('scheduling', wintypes.DWORD)]
        class IoCounters(ctypes.Structure):
            _fields_ = [(name, ctypes.c_ulonglong) for name in ('readOps', 'writeOps', 'otherOps', 'readBytes', 'writeBytes', 'otherBytes')]
        class ExtendedLimits(ctypes.Structure):
            _fields_ = [('basic', BasicLimits), ('io', IoCounters), ('processMemory', ctypes.c_size_t),
                        ('jobMemory', ctypes.c_size_t), ('peakProcessMemory', ctypes.c_size_t), ('peakJobMemory', ctypes.c_size_t)]
        self.api = ctypes.WinDLL('kernel32', use_last_error=True)
        self.api.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        self.api.CreateJobObjectW.restype = wintypes.HANDLE
        self.api.GetCurrentProcess.restype = wintypes.HANDLE
        self.api.SetInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD]
        self.api.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        self.api.TerminateJobObject.argtypes = [wintypes.HANDLE, wintypes.UINT]
        self.handle = self.api.CreateJobObjectW(None, None)
        if not self.handle:
            raise ctypes.WinError(ctypes.get_last_error())
        limits = ExtendedLimits()
        limits.basic.flags = 0x200 | 0x2000  # JOB_MEMORY | KILL_ON_JOB_CLOSE
        limits.jobMemory = budget
        if not self.api.SetInformationJobObject(self.handle, 9, ctypes.byref(limits), ctypes.sizeof(limits)):
            raise ctypes.WinError(ctypes.get_last_error())
        if not self.api.AssignProcessToJobObject(self.handle, self.api.GetCurrentProcess()):
            raise ctypes.WinError(ctypes.get_last_error())

    def stop(self):
        # The diagnostic has already been saved. This also terminates this supervisor.
        if not self.api.TerminateJobObject(self.handle, 137):
            raise ctypes.WinError(ctypes.get_last_error())


def supervise(comfy, status_path, arguments):
    if os.name != 'nt':
        raise RuntimeError('The protected ComfyUI launcher currently requires Windows.')
    memory = memory_status()
    budget = memory_budget(memory)
    log_path = Path(status_path).parent / ('comfy-' + uuid.uuid4().hex + '.log')
    state = {**memory, 'state': 'starting', 'protected': False, 'limitBytes': budget,
             'reserveBytes': RESERVE, 'stopThresholdBytes': STOP_THRESHOLD, 'logPath': str(log_path)}
    save_status(status_path, state)
    try:
        job = WindowsMemoryJob(budget)
        # Protection is installed before starting Python, including venv launcher descendants.
        log_path.parent.mkdir(parents=True, exist_ok=True)
        with log_path.open('w', encoding='utf-8') as log:
            child = subprocess.Popen([sys.executable, '-u', __file__, 'worker', '--comfy', str(comfy), '--', *arguments],
                                     stdout=log, stderr=log, creationflags=subprocess.CREATE_NO_WINDOW)
            state.update(state='running', protected=True, pid=child.pid)
            last_saved = 0
            while child.poll() is None:
                memory = memory_status()
                state.update(memory)
                reason = pressure_reason(memory)
                if reason:
                    state.update(state='error', protected=False, error=reason, exitCode=137)
                    save_status(status_path, state)
                    job.stop()
                    return
                if time.monotonic() - last_saved >= 1:
                    save_status(status_path, state)
                    last_saved = time.monotonic()
                time.sleep(.1)
            state.update(state='stopped' if child.returncode == 0 else 'error', protected=False, exitCode=child.returncode,
                         error=f'ComfyUI exited (code {child.returncode}). See the saved engine log. Completed clips were kept.')
            save_status(status_path, state)
    except Exception as error:
        state.update(state='error', protected=False, error=str(error))
        save_status(status_path, state)
        raise


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['launch', 'worker'])
    parser.add_argument('--comfy', required=True)
    parser.add_argument('--status')
    args, arguments = parser.parse_known_args()
    arguments = arguments[1:] if arguments[:1] == ['--'] else arguments
    comfy = Path(args.comfy).resolve()
    if not (comfy / 'main.py').is_file():
        raise RuntimeError('Choose the ComfyUI folder containing main.py.')
    if args.mode == 'worker':
        os.chdir(comfy)
        sys.path.insert(0, str(comfy))
        sys.argv = [str(comfy / 'main.py'), *arguments]
        runpy.run_path(str(comfy / 'main.py'), run_name='__main__')
    else:
        if not args.status:
            raise RuntimeError('A persistent engine status path is required.')
        started = time.time() * 1000
        try:
            supervise(comfy, Path(args.status), arguments)
        except Exception as error:
            try:
                previous = json.loads(Path(args.status).read_text(encoding='utf-8'))
            except (OSError, ValueError):
                previous = {}
            if previous.get('updatedAt', 0) < started:
                save_status(args.status, {'state': 'error', 'protected': False, 'error': str(error),
                                         'availableBytes': 0, 'totalBytes': 0, 'limitBytes': 0, 'reserveBytes': RESERVE,
                                         'stopThresholdBytes': STOP_THRESHOLD, 'logPath': ''})
            raise


if __name__ == '__main__':
    main()
