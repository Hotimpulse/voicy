"""Fast, offline regression checks: python -m unittest discover -s resources -p test_sound_effects.py."""
import json
import os
import sys
from pathlib import Path
import tempfile
import unittest
from types import ModuleType, SimpleNamespace
from unittest.mock import patch

import sound_effects_cli as cli
import sound_effects_worker as worker


class ModelReadinessTests(unittest.TestCase):
    def install_fixture(self, root, model):
        python = Path(cli.env_python(root, model["id"]))
        python.parent.mkdir(parents=True)
        python.touch()
        Path(cli.ready_marker(root, model["id"])).write_text(json.dumps({
            "requirements": cli.requirements_fingerprint(model)
        }))
        rows = []
        paths = [Path(root, item["path"]) for item in model["files"]]
        for group in model["hubFiles"]:
            cache = Path(root, model["id"], "hf", "hub", "models--" + group["repo"].replace("/", "--"))
            revision = "a" * 40
            (cache / "refs").mkdir(parents=True)
            (cache / "refs" / "main").write_text(revision)
            paths.extend(cache / "snapshots" / revision / filename for filename in group["files"])
        for path in paths:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"weights")
            rows.append({"path": os.path.relpath(path, root), "bytes": 7})
        Path(root, model["id"], "weights-ready.json").write_text(json.dumps({"files": rows}))
        return paths

    def test_all_models_require_complete_files_and_recorded_sizes(self):
        for model in cli.load_catalog().values():
            with self.subTest(model=model["id"]), tempfile.TemporaryDirectory() as root:
                paths = self.install_fixture(root, model)
                self.assertEqual(cli.model_status(root, model)["state"], "ready")
                paths[-1].write_bytes(b"truncated")
                status = cli.model_status(root, model)
                self.assertEqual(status["state"], "needs-weights")
                self.assertEqual(len(status["missingFiles"]), 1)
                paths[-1].unlink()
                self.assertFalse(cli.model_status(root, model)["weightsReady"])

    def test_generation_rejects_stale_readiness_before_loading_gpu(self):
        model = cli.load_catalog()["mmaudio"]
        with tempfile.TemporaryDirectory() as root:
            paths = self.install_fixture(root, model)
            paths[-1].unlink()
            with patch.object(cli, "run_streaming") as worker, patch.object(cli, "wait_until_ready") as gpu:
                with self.assertRaisesRegex(cli.CliError, "bigvgan_generator.pt") as caught:
                    cli.run_generation(SimpleNamespace(root=root), model, [], "test")
                self.assertEqual(caught.exception.exit_code, cli.EXIT_NOT_INSTALLED)
                worker.assert_not_called()
                gpu.assert_not_called()

    def test_missing_main_ref_is_not_an_offline_ready_cache(self):
        model = cli.load_catalog()["audiogen"]
        with tempfile.TemporaryDirectory() as root:
            self.install_fixture(root, model)
            Path(root, "audiogen", "hf", "hub", "models--facebook--audiogen-medium", "refs", "main").unlink()
            self.assertEqual(cli.model_status(root, model)["state"], "needs-weights")

    def test_download_must_not_mark_incomplete_worker_result_ready(self):
        model = cli.load_catalog()["audiogen"]
        with tempfile.TemporaryDirectory() as root:
            Path(root, model["id"]).mkdir()
            with patch.object(cli, "require_environment", return_value="python"), \
                 patch.object(cli, "run_streaming", return_value=(0, {"type": "result", "files": []})):
                with self.assertRaisesRegex(cli.CliError, "download is incomplete"):
                    cli.command_download(SimpleNamespace(root=root, model=model["id"]), {model["id"]: model})
            self.assertFalse(Path(root, model["id"], "weights-ready.json").exists())

    def test_model_environment_overrides_inherited_hub_caches(self):
        with tempfile.TemporaryDirectory() as root, patch.dict(os.environ, {
            "HF_HUB_CACHE": "some-other-cache", "HUGGINGFACE_HUB_CACHE": "some-other-cache",
            "TRANSFORMERS_CACHE": "some-other-cache", "AUDIOCRAFT_CACHE_DIR": "some-other-cache"
        }):
            env = cli.model_env(root, "audiogen")
            for key in ("HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE", "TRANSFORMERS_CACHE", "AUDIOCRAFT_CACHE_DIR"):
                self.assertEqual(env[key], os.path.join(root, "audiogen", "hf", "hub"))

    def test_download_replaces_a_truncated_hub_file_and_reuses_intact_files(self):
        model = cli.load_catalog()["audiogen"]
        hub = ModuleType("huggingface_hub")
        errors = ModuleType("huggingface_hub.errors")
        errors.GatedRepoError = type("GatedRepoError", (Exception,), {})
        errors.RepositoryNotFoundError = type("RepositoryNotFoundError", (Exception,), {})
        with tempfile.TemporaryDirectory() as root:
            paths = self.install_fixture(root, model)
            damaged = paths[0]
            damaged.write_bytes(b"broken")

            def cached(repo_id, filename, **kwargs):
                return str(Path(root, "audiogen", "hf", "hub", "models--" + repo_id.replace("/", "--"),
                                "snapshots", "a" * 40, filename))

            def download(repo_id, filename, **kwargs):
                path = cached(repo_id, filename)
                if kwargs.get("force_download"):
                    Path(path).write_bytes(b"weights")
                return path

            hub.try_to_load_from_cache = cached
            hub.hf_hub_download = unittest.mock.Mock(side_effect=download)
            with patch.dict(sys.modules, {"huggingface_hub": hub, "huggingface_hub.errors": errors}), \
                 patch.dict(os.environ, {"HF_HOME": os.path.join(root, "audiogen", "hf")}), \
                 patch.object(worker, "root_dir", return_value=root), patch.object(worker, "send"):
                worker.command_download("audiogen")
            calls = hub.hf_hub_download.call_args_list
            self.assertTrue(calls[0].kwargs["force_download"])
            self.assertTrue(all(not call.kwargs["force_download"] for call in calls[1:]))
            self.assertEqual(cli.missing_model_files(root, model), [])

    def test_ready_marker_cannot_hide_a_missing_vocoder(self):
        model = cli.load_catalog()["mmaudio"]
        with tempfile.TemporaryDirectory() as root:
            python = Path(cli.env_python(root, model["id"]))
            python.parent.mkdir(parents=True)
            python.touch()
            Path(cli.ready_marker(root, model["id"])).write_text(json.dumps({
                "requirements": cli.requirements_fingerprint(model)
            }))
            rows = []
            for item in model["files"]:
                path = Path(root, item["path"])
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"weights")
                rows.append({"path": item["path"], "bytes": 7})
            # This is the old completed download: CLIP is present, BigVGAN is not.
            group = model["hubFiles"][0]
            for filename in group["files"]:
                path = Path(root, "mmaudio", "hf", "hub", "models--" + group["repo"].replace("/", "--"),
                            "snapshots", group["revision"], filename)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"weights")
                rows.append({"path": os.path.relpath(path, root), "bytes": 7})
            marker = Path(root, "mmaudio", "weights-ready.json")
            marker.parent.mkdir(parents=True, exist_ok=True)
            marker.write_text(json.dumps({"files": rows}))
            status = cli.model_status(root, model)
            self.assertEqual(status["state"], "needs-weights",
                             "MMAudio reports Ready although its BigVGAN vocoder is missing")
            self.assertFalse(status["weightsReady"])


if __name__ == "__main__":
    unittest.main()
