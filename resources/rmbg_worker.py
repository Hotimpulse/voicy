import json
import os
import sys
import traceback


MODEL_ID = "briaai/RMBG-2.0"
MODEL_REVISION = "94cba2d85601297da7332f9882f313bd339d1a1d"


def send(payload):
    print("VOICY_JSON:" + json.dumps(payload, ensure_ascii=False), flush=True)


def load_model(local_files_only):
    from transformers import AutoModelForImageSegmentation

    return AutoModelForImageSegmentation.from_pretrained(
        MODEL_ID,
        revision=MODEL_REVISION,
        trust_remote_code=True,
        local_files_only=local_files_only,
        token=None,
    )


def download_model():
    from huggingface_hub import snapshot_download

    token = os.environ.get("HF_TOKEN") or None
    snapshot_download(
        repo_id=MODEL_ID,
        revision=MODEL_REVISION,
        token=token,
        ignore_patterns=["*.png", "*.jpg", "*.jpeg", "onnx/*"],
    )
    send({"type": "downloaded", "revision": MODEL_REVISION})


def remove_background(source_path, output_path):
    from PIL import Image
    import torch
    from torchvision import transforms

    device = "cuda" if torch.cuda.is_available() else "cpu"
    torch.set_float32_matmul_precision("high")
    model = load_model(local_files_only=True)
    model.to(device)
    model.eval()

    source = Image.open(source_path).convert("RGBA")
    transform = transforms.Compose([
        transforms.Resize((1024, 1024)),
        transforms.ToTensor(),
        transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])
    ])
    tensor = transform(source.convert("RGB")).unsqueeze(0).to(device)
    with torch.no_grad():
        prediction = model(tensor)[-1].sigmoid().cpu()
    alpha = transforms.ToPILImage()(prediction[0].squeeze()).resize(source.size, Image.Resampling.LANCZOS)
    source.putalpha(alpha)
    source.save(output_path, "PNG")
    send({"type": "complete", "device": device})


try:
    if len(sys.argv) == 2 and sys.argv[1] == "--download-model":
        download_model()
    elif len(sys.argv) == 4 and sys.argv[1] == "--remove-background":
        remove_background(sys.argv[2], sys.argv[3])
    else:
        raise ValueError("Expected --download-model or --remove-background input output.")
except Exception as error:
    send({"type": "error", "error": str(error), "details": traceback.format_exc()})
    sys.exit(1)
