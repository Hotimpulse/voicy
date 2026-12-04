# Local image models

Status for v0.3.1: Thumbnail uses the externally owned shared ComfyUI installation. The app's **Models** page manages
supported speech/audio/video snapshots; it does not replace shared ComfyUI image models. See
[Model repositories](MODEL_REPOSITORIES.md) and [Architecture](ARCHITECTURE.md) for ownership and storage rules.

The Thumbnail workspace has a Generate image action with MiniMax H3 Image INT8 and Qwen Image 2.1 Turbo INT8 choices. Face Studio offers these local choices and the existing GPT Image 2 API option. The selected choice is saved per project; every generated layer stores its actual model, prompt and generation time. Layer labels remain unchanged when the picker changes. Exported PNGs also contain `VoicyGeneration` text metadata listing visible generated layers without changing the pixels.

Local requests use the shared ComfyUI engine at `http://127.0.0.1:8188`. Start it in Home Automation → Services before generating. Voicy never stops an engine owned by another app; both apps share ComfyUI's execution queue. Original local outputs, including their Comfy workflow metadata, are saved in `G:/COMFY_MODELS/Outputs/voicy`.

MiniMax requires ComfyUI 0.45.0 or later and the three files installed under `G:/COMFY_MODELS/models/ComfyUI`: `diffusion_models/minimax_h3_image_pruned_int8_convrot.safetensors`, `text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors`, and `vae/minimax_h3_image_vae_fp16.safetensors`. Missing files/nodes produce an actionable error before submission. The optional prompt expander is omitted; write detailed English prompts. Regular images use 2048×2048; face reactions use the uploaded reference with 1024×1536 outputs.

Generation is never silently retried after uncertain submission, lost history, cancellation or timeout. Check the shared Comfy queue/output first to avoid duplicate images. A cancelled wait may leave the already submitted image running on the shared engine.

Verification: `npm run build`; `npm test -- src/main/thumbnails/localImageGenerator.test.ts src/shared/imageProvenance.test.ts`. Real model inference must be checked separately after all weights are downloaded and verified.
