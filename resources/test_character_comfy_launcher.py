import unittest
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch
import character_comfy_launcher as guard


class MemoryGuardTests(unittest.TestCase):
    def test_a_status_reader_cannot_crash_the_supervisor_during_atomic_replace(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'status.json'
            original_replace = guard.os.replace
            attempts = []
            def replace(source, destination):
                attempts.append(destination)
                if len(attempts) < 3:
                    raise PermissionError('Reader briefly holds the status file')
                return original_replace(source, destination)
            with patch.object(guard.os, 'replace', side_effect=replace), patch.object(guard.time, 'sleep'):
                guard.save_status(path, {'state': 'running'})
            self.assertIn('running', path.read_text())
            self.assertEqual(len(attempts), 3)
    @unittest.skipUnless(os.name == 'nt', 'Windows Job Object enforcement')
    def test_windows_actually_refuses_an_allocation_above_the_job_limit(self):
        code = ('import character_comfy_launcher as guard; job=guard.WindowsMemoryJob(256*1024**2)\n'
                'try:\n value=bytearray(512*1024**2)\nexcept MemoryError:\n print("LIMIT_ENFORCED")\n')
        result = subprocess.run([sys.executable, '-c', code], cwd=os.path.dirname(guard.__file__),
                                capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('LIMIT_ENFORCED', result.stdout)
    def test_budget_accounts_for_other_apps_and_keeps_more_than_two_gib_free(self):
        memory = {'totalBytes': 64 * guard.GIB, 'availableBytes': 40 * guard.GIB, 'commitAvailableBytes': 80 * guard.GIB}
        self.assertEqual(guard.memory_budget(memory), 36 * guard.GIB)
        memory['commitAvailableBytes'] = 20 * guard.GIB
        self.assertEqual(guard.memory_budget(memory), 16 * guard.GIB)

    def test_does_not_start_without_safe_headroom(self):
        with self.assertRaisesRegex(RuntimeError, 'Not enough'):
            guard.memory_budget({'totalBytes': 64 * guard.GIB, 'availableBytes': 10 * guard.GIB, 'commitAvailableBytes': 80 * guard.GIB})

    def test_stops_before_the_os_reserve_is_consumed_even_if_commit_is_the_problem(self):
        for memory in [{'availableBytes': 4 * guard.GIB, 'commitAvailableBytes': 80 * guard.GIB},
                       {'availableBytes': 32 * guard.GIB, 'commitAvailableBytes': 3 * guard.GIB}]:
            self.assertIn('2 GiB OS reserve', guard.pressure_reason(memory))
        self.assertIsNone(guard.pressure_reason({'availableBytes': 5 * guard.GIB, 'commitAvailableBytes': 80 * guard.GIB}))
