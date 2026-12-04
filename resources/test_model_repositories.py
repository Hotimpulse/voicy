import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import urllib.request

import model_repository_cli as manager
from model_versions import model_path

OLD = 'a' * 40
NEW = 'b' * 40
MODEL = dict(id='sample', title='Sample', domain='Speech', repository='owner/sample', cache='default',
             files=['config.json', 'model.safetensors'], required=['config.json', 'model.safetensors'])


def remote(revision=NEW, model=b'new weights'):
    files = []
    for name, content in [('config.json', b'{}'), ('model.safetensors', model)]:
        files.append(dict(rfilename=name, size=len(content), lfs=dict(sha256=hashlib.sha256(content).hexdigest())))
    return dict(sha=revision, siblings=files)


class Repositories(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.manifest = self.root / 'manifest.json'
        self.context = dict(defaultHub=str(self.root/'hub'), root=str(self.root/'managed'), manifest=str(self.manifest),
                            faceRoot=str(self.root/'face'), qwenHub=str(self.root/'qwen'), soundRoot=str(self.root/'audio'), whisperRoot=str(self.root/'whisper'))
        self.current = self.root/'old'
        self.current.mkdir()
        (self.current/'config.json').write_bytes(b'{}')
        (self.current/'model.safetensors').write_bytes(b'old weights')
        files = manager.select_files(MODEL, remote(OLD, b'old weights'))
        self.state = dict(root=self.context['root'], active={'sample':dict(path=str(self.current), revision=OLD,
                          files=files, fingerprint=manager.fingerprint(files), managed=True)}, checks={})
        manager.save(self.manifest, self.state)

    def test_metadata_only_repository_change_is_current(self):
        with patch.object(manager, 'remote_info', return_value=remote(NEW, b'old weights')):
            manager.check_one(MODEL, self.state, self.context, None, {})
        row = manager.row_for(MODEL, self.state, self.context)
        self.assertEqual(row['state'], 'current')
        self.assertEqual(row['current']['revision'], OLD)
        self.assertEqual(row['latestRevision'], NEW)
        self.assertEqual(row['changedFiles'], 0)

    def test_same_revision_does_not_report_uncached_optional_file_as_an_upstream_change(self):
        files = self.state['active']['sample']['files']
        self.state['active']['sample']['files'] = [file for file in files if file['name'] != 'config.json']
        with patch.object(manager, 'remote_info', return_value=remote(OLD, b'old weights')):
            manager.check_one(MODEL, self.state, self.context, None, {})
        row = manager.row_for(MODEL, self.state, self.context)
        self.assertEqual(row['state'], 'current')
        self.assertEqual(row['changedFiles'], 0)

    def test_weight_changes_offer_update_and_failed_checks_keep_error(self):
        with patch.object(manager, 'remote_info', return_value=remote()):
            manager.check_one(MODEL, self.state, self.context, None, {})
        self.assertEqual(manager.row_for(MODEL, self.state, self.context)['state'], 'update-available')
        with patch.object(manager, 'remote_info', side_effect=RuntimeError('offline')):
            manager.check_one(MODEL, self.state, self.context, None, {})
        row = manager.row_for(MODEL, self.state, self.context)
        self.assertEqual(row['state'], 'error')
        self.assertEqual(row['latestRevision'], NEW)
        self.assertEqual(row['error'], 'offline')

    def test_failed_or_cancelled_download_does_not_activate(self):
        def partial(repo, revision, file, destination, token, progress):
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.with_suffix('.part').write_bytes(b'partial')
            raise RuntimeError('download interrupted')
        before = self.manifest.read_bytes()
        with patch.object(manager, 'remote_info', return_value=remote()), patch.object(manager, 'download_file', side_effect=partial):
            with self.assertRaisesRegex(RuntimeError, 'interrupted'):
                manager.update_one(MODEL, self.state, self.context, self.manifest, None, NEW)
        self.assertEqual(self.manifest.read_bytes(), before)
        self.assertEqual((self.current/'model.safetensors').read_bytes(), b'old weights')

    def test_immutable_revision_is_activated_after_verification_and_can_roll_back(self):
        def download(repo, revision, file, destination, token, progress):
            self.assertEqual(revision, NEW)
            destination.parent.mkdir(parents=True, exist_ok=True)
            content = b'{}' if file['name'] == 'config.json' else b'new weights'
            destination.write_bytes(content)
            return hashlib.sha1(content).hexdigest()
        with patch.object(manager, 'remote_info', return_value=remote()) as fetch, patch.object(manager, 'download_file', side_effect=download):
            manager.update_one(MODEL, self.state, self.context, self.manifest, None, NEW)
            self.assertEqual(fetch.call_args.args[1], NEW)
        selected = json.loads(self.manifest.read_text())
        self.assertEqual(selected['active']['sample']['revision'], NEW)
        self.assertEqual(selected['previous']['sample']['path'], str(self.current))
        request = self.root/'request.json'
        request.write_text(json.dumps({**self.context, 'whisper':[MODEL]}))
        with patch('sys.argv', ['worker', 'rollback', '--id', 'sample', '--request', str(request)]), contextlib.redirect_stdout(io.StringIO()):
            manager.main()
        self.assertEqual(json.loads(self.manifest.read_text())['active']['sample']['revision'], OLD)
        with patch.dict(os.environ, {'VOICY_MODEL_REPOSITORIES_FILE':str(self.manifest)}):
            self.assertEqual(model_path('sample', 'fallback'), str(self.current))

    def test_corrupt_selected_snapshot_does_not_fall_back(self):
        (self.current/'model.safetensors').write_bytes(b'x')
        self.assertEqual(manager.row_for(MODEL, self.state, self.context)['state'], 'error')
        with patch.dict(os.environ, {'VOICY_MODEL_REPOSITORIES_FILE':str(self.manifest)}):
            with self.assertRaisesRegex(RuntimeError, 'incomplete'):
                model_path('sample', 'fallback')

    def test_catalog_filtering_requires_known_files_and_rejects_traversal(self):
        for name in ['../bad', 'a/../bad', '/bad', 'C:/bad', 'a\\bad', 'a//bad', 'bad\0path']:
            with self.assertRaises(ValueError):
                manager.safe_name(name)
        with self.assertRaisesRegex(RuntimeError, 'no longer contains'):
            manager.select_files(MODEL, dict(siblings=[]))
        source = remote()
        source['siblings'].append(dict(rfilename='README.md', size=12, blobId='1'*40))
        self.assertEqual(len(manager.select_files(MODEL, source)), 2)

    def test_download_digest_failure_and_resume_are_checked(self):
        file = manager.select_files(MODEL, remote())[1]
        destination = self.root/'download.safetensors'
        part = destination.with_name(destination.name+'.part')
        part.write_bytes(b'new ')
        class Response(io.BytesIO):
            status = 206
            headers = {'Content-Range':'bytes 4-10/11'}
        with patch.object(manager, 'open_url', return_value=Response(b'weights')) as request:
            digest = manager.download_file('owner/repo', NEW, file, destination, None, lambda received:None)
            self.assertEqual(request.call_args.args[2], {'Range':'bytes=4-'})
        self.assertEqual(destination.read_bytes(), b'new weights')
        self.assertEqual(digest, hashlib.sha1(b'new weights').hexdigest())
        wrong = {**file, 'hash':'f'*64}
        with patch.object(manager, 'open_url', side_effect=lambda *args:Response(b'bad payload')), patch.object(manager.time, 'sleep'):
            with self.assertRaises(RuntimeError):
                manager.download_file('owner/repo', NEW, wrong, self.root/'bad', None, lambda received:None)
        self.assertFalse((self.root/'bad').exists())

    def test_authentication_is_removed_on_cross_host_redirect(self):
        request = urllib.request.Request('https://huggingface.co/owner/repo', headers={'Authorization':'Bearer secret'})
        redirected = manager.SafeRedirect().redirect_request(request, None, 302, 'Found', {}, 'https://cdn.example/model')
        self.assertFalse(redirected.has_header('Authorization'))
        with self.assertRaisesRegex(RuntimeError, 'insecure'):
            manager.SafeRedirect().redirect_request(request, None, 302, 'Found', {}, 'http://cdn.example/model')


if __name__ == '__main__':
    unittest.main()
