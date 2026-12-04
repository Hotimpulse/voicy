import json
import os
import sys
import tempfile
import traceback
import wave
from pathlib import Path
from model_versions import selected_model, model_path

os.environ.setdefault("MPLCONFIGDIR", os.path.join(tempfile.gettempdir(), "voicy-matplotlib"))

def send(payload):
    print("VOICY_JSON:" + json.dumps(payload, ensure_ascii=False), flush=True)


def pad_silence(path, leading_seconds=0.25, trailing_seconds=0.35):
    temporary_path = path + ".padded.wav"
    with wave.open(path, "rb") as source:
        params = source.getparams()
        frames = source.readframes(params.nframes)
    bytes_per_frame = params.nchannels * params.sampwidth
    leading_silence = b"\0" * round(params.framerate * leading_seconds) * bytes_per_frame
    trailing_silence = b"\0" * round(params.framerate * trailing_seconds) * bytes_per_frame
    with wave.open(temporary_path, "wb") as destination:
        destination.setparams(params)
        destination.writeframes(leading_silence)
        destination.writeframes(frames)
        destination.writeframes(trailing_silence)
    os.replace(temporary_path, path)


def normalize_text(value):
    return " ".join(str(value).split()).strip()


def prepare_generated_text(value):
    text = normalize_text(value)
    if not text.endswith((".", "!", "?", "…", "。", "！", "？")):
        text += "."
    # F5-TTS can occasionally lose the onset of the first spoken token at the
    # conditioning-to-generation boundary.  A leading ellipsis gives the
    # model a short, silent prompt segment to settle into generation.  Unlike
    # a spoken warm-up word (for example, "oh"), it never adds a word to the
    # message the listener hears.
    return "… " + text


try:
    from f5_tts.api import F5TTS

    selected = selected_model("f5-tts")
    options = {}
    if selected:
        folder = Path(selected["path"]) / "F5TTS_v1_Base"
        options["ckpt_file"] = str(folder / "model_1250000.safetensors")
        if (folder / "vocab.txt").is_file():
            options["vocab_file"] = str(folder / "vocab.txt")
    vocoder = model_path("f5-vocos", None)
    if vocoder:
        options["vocoder_local_path"] = vocoder
    engine = F5TTS(model="F5TTS_v1_Base", device="cuda", **options)
    send({"type": "ready"})
    if "--check" in sys.argv:
        sys.exit(0)
except Exception as error:
    send({"type": "fatal", "error": str(error), "details": traceback.format_exc()})
    sys.exit(1)


for raw_line in sys.stdin:
    request = {}
    try:
        request = json.loads(raw_line)
        engine.infer(
            ref_file=request["referenceAudioPath"],
            # A clean boundary between the reference transcript and generated
            # text is important: stray newlines can make the model repeat the
            # end of the conditioning prompt.
            ref_text=normalize_text(request["referenceText"]),
            gen_text=prepare_generated_text(request["text"]),
            speed=float(request.get("speed", 1.0)),
            nfe_step=32,
            file_wave=request["outputPath"],
            show_info=lambda _message: None,
        )
        pad_silence(request["outputPath"])
        send({"type": "complete", "id": request["id"], "outputPath": request["outputPath"]})
    except Exception as error:
        send({"type": "error", "id": request.get("id"), "error": str(error)})
