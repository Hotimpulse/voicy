import { randomInt } from 'node:crypto';
type Node = { class_type: string; inputs: Record<string, unknown> };
export function qwenGraph(
  prompt: string,
  width: number,
  height: number,
  prefix: string,
  references: string[] = []
): Record<string, Node> {
  const graph: Record<string, Node> = {
    '1': {
      class_type: 'UNETLoader',
      inputs: { unet_name: 'qwen_image_2.1_int8_convrot.safetensors', weight_dtype: 'default' },
    },
    '2': {
      class_type: 'ViggleTurboLora',
      inputs: {
        model: ['1', 0],
        lora_name: 'Qwen-Image-2.1-viggle-turbo-v0.2.1-6step-lora-r256.safetensors',
        strength: 1,
      },
    },
    '3': {
      class_type: 'CLIPLoader',
      inputs: { clip_name: 'qwen3vl_8b_int8_convrot.safetensors', type: 'qwen_image', device: 'default' },
    },
    '4': { class_type: 'VAELoader', inputs: { vae_name: 'qwen_image_2.1_vae_bf16.safetensors' } },
    '5': {
      class_type: 'TextEncodeQwenImage21',
      inputs: { clip: ['3', 0], vae: ['4', 0], prompt, negative_prompt: '', resolution: 1024 },
    },
    '6': {
      class_type: 'EmptyLatentImage',
      inputs: { width: Math.ceil(width / 8) * 8, height: Math.ceil(height / 8) * 8, batch_size: 1 },
    },
    '7': { class_type: 'BasicGuider', inputs: { model: ['2', 0], conditioning: ['5', 0] } },
    '8': { class_type: 'RandomNoise', inputs: { noise_seed: randomInt(2 ** 30) } },
    '9': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    '10': {
      class_type: 'ViggleTurboSigmas',
      inputs: { latent: ['6', 0], nodes: '1.0, 0.9375, 0.875, 0.75, 0.5, 0.25' },
    },
    '11': {
      class_type: 'SamplerCustomAdvanced',
      inputs: { noise: ['8', 0], guider: ['7', 0], sampler: ['9', 0], sigmas: ['10', 0], latent_image: ['6', 0] },
    },
    '12': { class_type: 'VAEDecode', inputs: { samples: ['11', 0], vae: ['4', 0] } },
    '13': { class_type: 'SaveImage', inputs: { images: ['12', 0], filename_prefix: prefix } },
  };
  // Latents use eight-pixel blocks. Return the exact requested dimensions even
  // for odd sizes, without silently rounding the saved image.
  if (width % 8 || height % 8) {
    graph['14'] = {
      class_type: 'ImageScale',
      inputs: { image: ['12', 0], upscale_method: 'lanczos', width, height, crop: 'disabled' },
    };
    graph['13']!.inputs.images = ['14', 0];
  }
  references.forEach((filename, index) => {
    const nodeId = String(20 + index);
    graph[nodeId] = { class_type: 'LoadImage', inputs: { image: filename } };
    graph['5']!.inputs[`images.image_${index + 1}`] = [nodeId, 0];
  });
  if (references.length) graph['5']!.inputs.resolution = 512;
  return graph;
}

export function minimaxGraph(
  prompt: string,
  width: number,
  height: number,
  prefix: string,
  references: string[] = []
): Record<string, Node> {
  const graph: Record<string, Node> = {
    '1': {
      class_type: 'UNETLoader',
      inputs: { unet_name: 'minimax_h3_image_pruned_int8_convrot.safetensors', weight_dtype: 'default' },
    },
    '3': {
      class_type: 'CLIPLoader',
      inputs: { clip_name: 'qwen3vl_32b_minimax_h3_int8_convrot.safetensors', type: 'minimax', device: 'default' },
    },
    '4': { class_type: 'VAELoader', inputs: { vae_name: 'minimax_h3_image_vae_fp16.safetensors' } },
    '5': {
      class_type: 'MiniMaxH3ImageConditioning',
      inputs: {
        clip: ['3', 0],
        vae: ['4', 0],
        prompt,
        width: Math.ceil(width / 32) * 32,
        height: Math.ceil(height / 32) * 32,
      },
    },
    '7': { class_type: 'BasicGuider', inputs: { model: ['1', 0], conditioning: ['5', 0] } },
    '8': { class_type: 'RandomNoise', inputs: { noise_seed: randomInt(2 ** 30) } },
    '9': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    '10': { class_type: 'BasicScheduler', inputs: { model: ['1', 0], scheduler: 'simple', steps: 6, denoise: 1 } },
    '11': {
      class_type: 'SamplerCustomAdvanced',
      inputs: { noise: ['8', 0], guider: ['7', 0], sampler: ['9', 0], sigmas: ['10', 0], latent_image: ['5', 1] },
    },
    '12': {
      class_type: 'VAEDecodeTiled',
      inputs: {
        samples: ['11', 0],
        vae: ['4', 0],
        tile_size: 512,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8,
      },
    },
    '13': { class_type: 'SaveImage', inputs: { images: ['12', 0], filename_prefix: prefix } },
  };
  if (width % 32 || height % 32) {
    graph['14'] = {
      class_type: 'ImageScale',
      inputs: { image: ['12', 0], upscale_method: 'lanczos', width, height, crop: 'disabled' },
    };
    graph['13']!.inputs.images = ['14', 0];
  }
  references.forEach((image, index) => {
    const id = String(20 + index);
    graph[id] = { class_type: 'LoadImage', inputs: { image } };
    graph['5']!.inputs[`images.image_${index + 1}`] = [id, 0];
  });
  return graph;
}
