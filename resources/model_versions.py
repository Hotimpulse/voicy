"""Small runtime seam: resolve only completely verified, explicitly selected snapshots."""
import json
import os
from pathlib import Path


def selected_model(model_id):
    manifest = os.environ.get("VOICY_MODEL_REPOSITORIES_FILE")
    if not manifest:
        return None
    try:
        state = json.loads(Path(manifest).read_text(encoding="utf-8"))
        model = state.get("active", {}).get(model_id)
        if model:
            path = Path(model["path"])
            if not path.is_dir() or not all((path / file["name"]).is_file() and
                    (path / file["name"]).stat().st_size == file["size"] for file in model.get("files", [])):
                raise RuntimeError(f"The selected {model_id} snapshot is incomplete. Repair it or roll back in Models.")
        return model
    except FileNotFoundError:
        return None


def model_path(model_id, fallback):
    model = selected_model(model_id)
    return model["path"] if model else fallback
