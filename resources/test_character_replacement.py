import contextlib
import hashlib
import io
import itertools
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import character_replacement_setup as setup
import model_repository_cli as repositories


class CharacterSetupTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.data = b'verified local weight bytes'
        self.model = {'key': 'video', 'title': 'Fixture', 'repository': 'owner/model',
                      'revision': 'a' * 40, 'name': 'weights.safetensors',
                      'destination': 'diffusion_models/weights.safetensors',
                      'size': len(self.data), 'hash': hashlib.sha256(self.data).hexdigest()}
        self.destination = self.root / self.model['destination']
        self.destination.parent.mkdir()

    def response(self, data=None, status=206):
        response = io.BytesIO(self.data if data is None else data)
        response.status = status
        response.headers = {'Content-Range': f'bytes 0-{len(self.data)-1}/{len(self.data)}'}
        return response

    def test_completed_transfer_is_verified_before_replacing_a_weight(self):
        self.destination.write_bytes(b'old working model')
        with patch.object(setup, 'open_url', side_effect=lambda *a, **k: self.response()), contextlib.redirect_stdout(io.StringIO()):
            setup.parallel_download(self.model, self.destination)
        self.assertEqual(self.destination.read_bytes(), self.data)
        self.assertFalse(self.destination.with_name(self.destination.name + '.chunks').exists())

    def test_corrupt_bytes_cannot_replace_the_previous_weight(self):
        self.destination.write_bytes(b'old working model')
        with patch.object(setup, 'open_url', side_effect=lambda *a, **k: self.response(b'x' * len(self.data))), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(RuntimeError, 'checksum'):
                setup.parallel_download(self.model, self.destination)
        self.assertEqual(self.destination.read_bytes(), b'old working model')
        self.assertFalse(self.destination.with_name(self.destination.name + '.chunks').exists())
        with patch.object(setup, 'open_url', side_effect=lambda *a, **k: self.response()), contextlib.redirect_stdout(io.StringIO()):
            setup.parallel_download(self.model, self.destination)
        self.assertEqual(self.destination.read_bytes(), self.data)

    def test_range_ignored_by_source_is_rejected(self):
        with patch.object(setup, 'open_url', side_effect=lambda *a, **k: self.response(status=200)), patch.object(setup.time, 'sleep'), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(RuntimeError, 'byte range'):
                setup.parallel_download(self.model, self.destination)
        self.assertFalse(self.destination.exists())

    def test_completed_chunks_resume_without_downloading_again(self):
        chunks = self.destination.with_name(self.destination.name + '.chunks')
        chunks.mkdir()
        (chunks / '0').write_bytes(self.data)
        with patch.object(setup, 'open_url') as network, contextlib.redirect_stdout(io.StringIO()):
            setup.parallel_download(self.model, self.destination)
        network.assert_not_called()
        self.assertEqual(self.destination.read_bytes(), self.data)

    def test_resumed_download_reports_assembly_progress_and_refreshes_status(self):
        self.data = b'x' * (8 * 1024**2) + b'tail'
        self.model.update(size=len(self.data), hash=hashlib.sha256(self.data).hexdigest())
        chunks = self.destination.with_name(self.destination.name + '.chunks')
        chunks.mkdir()
        (chunks / '0').write_bytes(self.data)
        status_path = self.root / 'progress.json'
        reports = []

        def capture(kind, **values):
            if status_path.exists():
                reports.append(setup.read_json(status_path, {}))

        with patch.object(setup, 'STATUS_PATH', status_path), \
                patch.object(setup, 'repository_emit', side_effect=capture), \
                patch.object(setup.time, 'monotonic', side_effect=itertools.count(0, 2)), \
                patch.object(setup, 'open_url') as network:
            setup.parallel_download(self.model, self.destination)
        # emit persists after publishing, so include the final persisted snapshot too.
        reports.append(setup.read_json(status_path, {}))
        network.assert_not_called()
        assembly = [row for row in reports if row['message'] == 'Assembling Fixture']
        self.assertTrue(assembly, 'Cached chunks must leave the downloading phase before disk assembly')
        self.assertEqual(assembly[0]['percent'], 0)
        self.assertTrue(any(0 < row['percent'] < 100 for row in assembly))
        self.assertEqual(assembly[-1]['percent'], 100)
        self.assertTrue(all(row['state'] == 'running' and row['updatedAt'] > 0 for row in assembly))
        self.assertEqual(self.destination.read_bytes(), self.data)

    def test_checksum_verification_reports_byte_progress(self):
        self.data = b'x' * (8 * 1024**2) + b'tail'
        self.model.update(size=len(self.data), hash=hashlib.sha256(self.data).hexdigest())
        reports = []
        with patch.object(setup, 'repository_emit', side_effect=lambda kind, **values: reports.append(values)), \
                patch.object(setup.time, 'monotonic', side_effect=itertools.count(0, 2)), \
                patch.object(setup, 'open_url', side_effect=lambda *a, **k: self.response()):
            setup.parallel_download(self.model, self.destination)
        checking = [row for row in reports if row.get('message') == 'Checking SHA-256 for Fixture']
        self.assertEqual(checking[0].get('percent'), 0)
        self.assertTrue(any(0 < row.get('percent', 0) < 100 for row in checking))
        self.assertEqual(checking[-1].get('percent'), 100)

    def test_source_inventory_and_ready_status_require_the_verified_file(self):
        self.destination.write_bytes(self.data)
        record = {**self.model, 'mtimeNs': self.destination.stat().st_mtime_ns}
        setup.save(self.root / 'voicy-character-replacement.json', {'models': {'video': record}})
        definition = {'id': 'character-video', 'cache': 'character', 'repository': 'owner/model', 'required': ['weights.safetensors']}
        with patch.object(setup, 'CATALOG', {'models': [self.model]}):
            self.assertTrue(setup.model_status(self.root)[0]['installed'])
            found = repositories.discover(definition, {'characterRoot': str(self.root)})
            self.assertEqual(found['revision'], 'a' * 40)
            self.destination.write_bytes(b'bad')
            self.assertFalse(setup.model_status(self.root)[0]['installed'])
            self.assertIsNone(repositories.discover(definition, {'characterRoot': str(self.root)}))


if __name__ == '__main__':
    unittest.main()
