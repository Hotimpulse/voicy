import json
import sys
import traceback
from model_versions import model_path

MODEL_ID = "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice"


def send(payload):
    print("VOICY_JSON:" + json.dumps(payload, ensure_ascii=False), flush=True)


try:
    import torch
    import soundfile as sf
    from qwen_tts import Qwen3TTSModel

    if not torch.cuda.is_available():
        raise RuntimeError("Qwen3-TTS needs a CUDA-enabled PyTorch installation and an NVIDIA GPU")
    if "--check" in sys.argv:
        send({"type": "ready"})
        sys.exit(0)

    send({"type": "progress", "message": "Loading Qwen3-TTS; first use downloads about 4.5 GB"})
    model = Qwen3TTSModel.from_pretrained(
        model_path("qwen-tts", MODEL_ID),
        device_map="cuda:0",
        dtype=torch.bfloat16,
        attn_implementation="sdpa",
    )
    send({"type": "ready"})
except Exception as error:
    send({"type": "fatal", "error": str(error), "details": traceback.format_exc()})
    sys.exit(1)


for raw_line in sys.stdin:
    request = {}
    try:
        request = json.loads(raw_line)
        arguments = {
            "text": request["text"],
            "language": request.get("language", "Auto"),
            "speaker": request["speaker"],
        }
        instruction = str(request.get("instruction", "")).strip()
        if instruction:
            arguments["instruct"] = instruction
        with torch.inference_mode():
            wavs, sample_rate = model.generate_custom_voice(**arguments)
        sf.write(request["outputPath"], wavs[0], sample_rate)
        send({"type": "complete", "id": request["id"], "outputPath": request["outputPath"]})
    except Exception as error:
        send({"type": "error", "id": request.get("id"), "error": str(error)})
