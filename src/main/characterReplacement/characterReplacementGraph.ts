import template from '../../../resources/openjutsu/simple.api.json';
import catalog from '../../../resources/character-replacement-models.json';
import type { CharacterReplacementRequest } from '../../shared/characterReplacement';

export type CharacterGraph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
export function characterReplacementGraph(
  request: CharacterReplacementRequest,
  id: string,
  image: string,
  video: string
): CharacterGraph {
  const graph = structuredClone(template) as CharacterGraph;
  graph['2'].inputs.image = image;
  graph['5'].inputs.video = video;
  // The input is already trimmed and includes silence when the original has no soundtrack.
  graph['5'].inputs.frame_load_cap = Math.ceil((request.preview ? 3 : request.durationSeconds) * 24);
  graph['11'].inputs.resolution = request.preview ? '480p' : request.resolution;
  graph['11'].inputs.seed = request.seed;
  graph['11'].inputs.clip_seconds = 6;
  graph['26'].inputs.run_name = `voicy-${id}`;
  graph['26'].inputs.generation_fingerprint = `${catalog.workflowRevision}:${id}`;
  graph['67'].inputs.filename = id;
  graph['67'].inputs.output_subfolder = 'voicy/character-replacement';
  // Leave the source soundtrack intact in final assembly; only mute what the generator hears.
  graph['68'].inputs.value = !request.useSourceAudio;
  if (request.useSourceAudio) {
    graph['31'].inputs.source_audio = ['6', 0];
    graph['30'].inputs['ref_video_audios.ref_video_audio_0'] = ['29', 12];
    delete graph['72'];
    delete graph['73'];
  }
  if (!request.includeHats) {
    for (const node of ['47', '48', '49', '50', '51', '52']) delete graph[node];
    graph['42'].inputs.mask = ['39', 0];
  }
  // Every dependency remains explicit; never let a pruned graph reference a removed node.
  for (const node of Object.values(graph))
    for (const input of Object.values(node.inputs))
      if (Array.isArray(input) && typeof input[0] === 'string' && !graph[input[0]])
        throw new Error('The character replacement workflow is incomplete.');
  return graph;
}

export type NodeRegistry = Record<
  string,
  { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }
>;
export function missingCharacterNodes(info: NodeRegistry): string[] {
  return [...new Set(Object.values(template).map((node) => node.class_type))].filter((type) => !info[type]);
}
export function validateCharacterGraph(graph: CharacterGraph, info: NodeRegistry): void {
  for (const node of Object.values(graph)) {
    const schema = info[node.class_type];
    if (!schema) throw new Error(`ComfyUI is missing ${node.class_type}. Install local dependencies and restart it.`);
    for (const key of ['unet_name', 'clip_name', 'vae_name', 'lora_name', 'ckpt_name']) {
      const options = schema.input?.required?.[key] ?? schema.input?.optional?.[key];
      if (
        typeof node.inputs[key] === 'string' &&
        Array.isArray(options) &&
        Array.isArray(options[0]) &&
        !options[0].includes(node.inputs[key])
      )
        throw new Error(`ComfyUI cannot find ${node.inputs[key]}. Check the model directory in Setup.`);
    }
  }
}
