import { randomUUID } from 'node:crypto';
import type { ThumbnailImageModel, ThumbnailLayer } from '../../shared/types';
import { FACE_PROMPTS } from './openAiThumbnailGenerator';
import { minimaxGraph, qwenGraph } from './localImageGraphs';

type LocalModel = Exclude<ThumbnailImageModel, 'gpt-image-2'>;
const base = 'http://127.0.0.1:8188';
export function assertLocalImageModel(value: unknown): LocalModel {
  if (value === 'qwen-image-2.1-int8' || value === 'minimax-h3-image-int8') return value;
  throw new Error('Choose a supported local image model.');
}

// Both apps use the same loopback engine and its single execution queue.
// Voicy observes it and never stops an engine owned by Home Automation.
export async function generateLocalImage(
  prompt: string,
  model: LocalModel,
  reference?: string,
  signal?: AbortSignal,
  request: typeof fetch = fetch
): Promise<ThumbnailLayer> {
  if (!prompt.trim() || prompt.length > 2000) throw new Error('Enter a prompt of 1–2000 characters.');
  signal?.throwIfAborted();
  let info: Record<string, { input?: { required?: Record<string, unknown> } }>;
  try {
    const response = await request(base + '/object_info', { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error('Node discovery failed');
    info = (await response.json()) as typeof info;
  } catch {
    throw new Error('Start ComfyUI in Home Automation → Services, then try again.');
  }
  const id = randomUUID();
  const prefix = `voicy/${id}`;
  const references: string[] = [];
  if (reference) {
    const match = reference.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match) throw new Error('Choose a PNG, JPEG or WebP reference image.');
    const data = Buffer.from(match[2]!, 'base64');
    if (data.length > 10 * 1024 * 1024) throw new Error('Choose a reference smaller than 10 MB.');
    const form = new FormData();
    const extension = match[1] === 'image/jpeg' ? 'jpg' : match[1]!.split('/')[1];
    const filename = `${id}-reference.${extension}`;
    form.append('image', new Blob([data], { type: match[1] }), filename);
    form.append('type', 'input');
    const response = await request(base + '/upload/image', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error('ComfyUI could not load the reference image.');
    const uploaded = (await response.json()) as { name?: string; subfolder?: string; type?: string };
    if (uploaded.name !== filename || uploaded.subfolder !== '' || uploaded.type !== 'input')
      throw new Error('Unexpected reference image path.');
    references.push(filename);
  }
  const graph = (model === 'minimax-h3-image-int8' ? minimaxGraph : qwenGraph)(
    prompt.trim(),
    reference ? 1024 : 2048,
    reference ? 1536 : 2048,
    prefix,
    references
  );
  for (const node of Object.values(graph)) {
    if (!info[node.class_type])
      throw new Error(`Update ComfyUI: missing ${node.class_type}. MiniMax needs version 0.45.0 or newer.`);
    for (const key of ['unet_name', 'clip_name', 'vae_name', 'lora_name']) {
      const options = info[node.class_type]?.input?.required?.[key];
      if (
        typeof node.inputs[key] === 'string' &&
        Array.isArray(options) &&
        Array.isArray(options[0]) &&
        !options[0].includes(node.inputs[key])
      )
        throw new Error(`Image model file is missing: ${node.inputs[key]}`);
    }
  }
  signal?.throwIfAborted();
  const submitted = await request(base + '/prompt', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: graph, client_id: id }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => {
    throw new Error(`Submission could not be confirmed. Check ComfyUI output voicy/${id} before retrying.`);
  });
  if (!submitted.ok) throw new Error(`ComfyUI rejected the image workflow (${submitted.status}).`);
  const result = (await submitted.json()) as { prompt_id?: string };
  if (typeof result.prompt_id !== 'string' || !result.prompt_id)
    throw new Error('ComfyUI returned no image job ID. Check its queue before retrying.');
  const deadline = Date.now() + 30 * 60_000;
  while (Date.now() < deadline) {
    if (signal?.aborted)
      throw new Error(
        `Stopped waiting. The submitted image may still finish in G:\\COMFY_MODELS\\Outputs\\voicy (${id}). Check before retrying.`
      );
    const response = await request(`${base}/history/${encodeURIComponent(result.prompt_id)}`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Could not check image job ${result.prompt_id}. Check ComfyUI before retrying.`);
    const history = (await response.json()) as Record<
      string,
      {
        status?: { status_str?: string; completed?: boolean };
        prompt?: unknown[];
        outputs?: Record<string, { images?: { filename: string; subfolder: string; type: string }[] }>;
      }
    >;
    const record = history[result.prompt_id];
    if (record?.status?.status_str === 'error')
      throw new Error('Local image generation failed. Inspect the ComfyUI log for details.');
    if (record?.status?.completed) {
      const images = record.outputs?.['13']?.images;
      const output = images?.[0];
      const submittedGraph = record.prompt?.[2] as typeof graph | undefined;
      const extra = record.prompt?.[3] as { client_id?: string } | undefined;
      if (
        record.status.status_str !== 'success' ||
        extra?.client_id !== id ||
        submittedGraph?.['13']?.inputs.filename_prefix !== prefix ||
        images?.length !== 1 ||
        !output ||
        output.type !== 'output' ||
        output.subfolder.replaceAll('\\', '/') !== 'voicy' ||
        !new RegExp(`^${id}_\\d+_\\.png$`).test(output.filename)
      )
        throw new Error('ComfyUI output did not match the submitted image.');
      const url = new URL(base + '/view');
      for (const [key, value] of Object.entries(output)) url.searchParams.set(key, value);
      const image = await request(url, { signal: AbortSignal.timeout(60_000) });
      if (!image.ok) throw new Error('Generated image could not be read. It remains in ComfyUI output.');
      const bytes = Buffer.from(await image.arrayBuffer());
      if (!bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
        throw new Error('The generated output is not a PNG image.');
      return {
        id,
        kind: reference ? 'face' : 'image',
        name: prompt.trim().slice(0, 60),
        visible: true,
        x: reference ? 57 : 0,
        y: reference ? 17 : 0,
        width: reference ? 36 : 100,
        height: reference ? 70 : 100,
        rotation: 0,
        imageDataUrl: `data:image/png;base64,${bytes.toString('base64')}`,
        generation: { model, prompt: prompt.trim(), createdAt: new Date().toISOString() },
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Image job ${result.prompt_id} is still unconfirmed. Inspect ComfyUI before retrying.`);
}

export async function generateLocalFaces(
  reference: string,
  model: LocalModel,
  signal?: AbortSignal,
  onProgress?: (completed: number, total: number) => void
): Promise<ThumbnailLayer[]> {
  const layers: ThumbnailLayer[] = [];
  for (const emotion of FACE_PROMPTS) {
    const prompt = `Edit <Picture 1>. Preserve the person's identity and facial features. Create a photorealistic, well-lit upper-body creator portrait: ${emotion}. Plain studio backdrop, entire head and upper torso in frame, facing camera. No text, logo, watermark or extra people.`;
    const layer = await generateLocalImage(prompt, model, reference, signal);
    layers.push({ ...layer, name: `Face: ${emotion.split(',')[0]}` });
    onProgress?.(layers.length, FACE_PROMPTS.length);
  }
  return layers;
}
