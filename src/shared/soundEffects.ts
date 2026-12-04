import catalogFile from '../../resources/sound-effects-models.json';

/**
 * Sound effects: text-to-audio models that run locally (MMAudio, AudioGen medium, Stable Audio Open 1.0).
 * The catalog is `resources/sound-effects-models.json`, shared with the Python CLI and worker.
 */
export type SoundEffectsModelId = 'mmaudio' | 'audiogen' | 'stable-audio-open';
export type SoundEffectsFormat = 'wav' | 'flac';
export type SoundEffectsModelState = 'ready' | 'needs-weights' | 'not-installed' | 'gated';

export interface SoundEffectsModelInfo {
  id: SoundEffectsModelId;
  title: string;
  variant: string;
  repository: string;
  sampleRate: number;
  channels: number;
  minSeconds: number;
  maxSeconds: number;
  defaultSeconds: number;
  supportsNegativePrompt: boolean;
  gated: boolean;
  approxVramGb: number;
  downloadGb: number;
  runtime: string;
  licence: string;
  licenceUrl: string;
}

export interface SoundEffectsModelStatus {
  id: SoundEffectsModelId;
  title: string;
  state: SoundEffectsModelState;
  environment: string;
  environmentInstalled: boolean;
  weightsReady: boolean;
  missingFiles?: string[];
  gated: boolean;
  licence: string;
  licenceUrl: string;
  runtime: string;
}

export interface SoundEffectsStatus {
  root: string;
  outputDirectory: string;
  pythonPath: string;
  models: SoundEffectsModelStatus[];
}

export interface SoundEffectsSettings {
  root: string;
  outputDirectory: string;
}

export interface SoundEffectsRequest {
  model: SoundEffectsModelId;
  prompt: string;
  negativePrompt: string;
  durationSeconds: number;
  seed?: number;
  variations: number;
  format: SoundEffectsFormat;
  name?: string;
}

export interface SoundEffectsBatchRequest {
  models: SoundEffectsModelId[];
  listPath: string;
  priorities: string[];
  variations?: number;
  maxClips?: number;
  format: SoundEffectsFormat;
}

export interface SoundEffectsRunResult {
  outputs: string[];
  skipped: number;
  outputDirectory: string;
  warnings: string[];
}

export type SoundEffectsEvent =
  | { type: 'progress'; stage?: string; message?: string; percent?: number; done?: number; total?: number }
  | { type: 'clip'; output: string; soundId: string; variation: number; seconds: number }
  | { type: 'result'; [key: string]: unknown }
  | { type: 'error'; code?: string; error: string }
  | { type: 'health'; label?: string; gpu?: Record<string, unknown>; freeRamGb?: number }
  | { type: 'log'; message: string };

export const SOUND_EFFECTS_MODELS: SoundEffectsModelInfo[] = (
  catalogFile as { models: SoundEffectsModelInfo[] }
).models.map((model) => ({
  id: model.id,
  title: model.title,
  variant: model.variant,
  repository: model.repository,
  sampleRate: model.sampleRate,
  channels: model.channels,
  minSeconds: model.minSeconds,
  maxSeconds: model.maxSeconds,
  defaultSeconds: model.defaultSeconds,
  supportsNegativePrompt: model.supportsNegativePrompt,
  gated: model.gated,
  approxVramGb: model.approxVramGb,
  downloadGb: model.downloadGb,
  runtime: model.runtime,
  licence: model.licence,
  licenceUrl: model.licenceUrl,
}));

export const SOUND_EFFECTS_EXIT_CODES = {
  watchdog: 5,
  gated: 6,
  notInstalled: 7,
  gpuNotReady: 8,
} as const;

export function findSoundEffectsModel(id: unknown): SoundEffectsModelInfo {
  const model = SOUND_EFFECTS_MODELS.find((item) => item.id === id);
  if (!model) throw new Error('Choose MMAudio, AudioGen, or Stable Audio Open.');
  return model;
}

export function validateSoundEffectsRequest(value: unknown): SoundEffectsRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid sound effects request');
  const request = value as Partial<SoundEffectsRequest>;
  const model = findSoundEffectsModel(request.model);
  const prompt = typeof request.prompt === 'string' ? request.prompt.trim() : '';
  if (!prompt) throw new Error('Describe the sound you want in the prompt.');
  if (prompt.length > 1000) throw new Error('Keep the prompt under 1000 characters.');
  const duration = Number(request.durationSeconds);
  if (!Number.isFinite(duration) || duration < model.minSeconds || duration > model.maxSeconds)
    throw new Error(`${model.title} makes clips from ${model.minSeconds} to ${model.maxSeconds} seconds.`);
  const variations = Number(request.variations);
  if (!Number.isInteger(variations) || variations < 1 || variations > 8) throw new Error('Choose 1 to 8 variations.');
  if (
    request.seed !== undefined &&
    (!Number.isInteger(request.seed) || request.seed < 0 || request.seed > 2_147_483_647)
  )
    throw new Error('The seed must be a whole number from 0 to 2147483647.');
  if (request.format !== 'wav' && request.format !== 'flac') throw new Error('Choose WAV or FLAC.');
  const negativePrompt =
    model.supportsNegativePrompt && typeof request.negativePrompt === 'string' ? request.negativePrompt.trim() : '';
  return {
    model: model.id,
    prompt,
    negativePrompt,
    durationSeconds: duration,
    seed: request.seed,
    variations,
    format: request.format,
    name: typeof request.name === 'string' ? request.name.trim().slice(0, 60) : undefined,
  };
}

export function validateSoundEffectsBatchRequest(value: unknown): SoundEffectsBatchRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid batch request');
  const request = value as Partial<SoundEffectsBatchRequest>;
  if (!Array.isArray(request.models) || request.models.length === 0) throw new Error('Choose at least one model.');
  const models = [...new Set(request.models.map((id) => findSoundEffectsModel(id).id))];
  if (typeof request.listPath !== 'string' || !/\.json$/i.test(request.listPath.trim()))
    throw new Error('Choose a sound list (.json) file.');
  const priorities = Array.isArray(request.priorities)
    ? request.priorities.filter((item): item is string => typeof item === 'string' && /^P[1-3]$/.test(item))
    : [];
  if (
    request.variations !== undefined &&
    (!Number.isInteger(request.variations) || request.variations < 1 || request.variations > 8)
  )
    throw new Error('Choose 1 to 8 variations.');
  if (request.maxClips !== undefined && (!Number.isInteger(request.maxClips) || request.maxClips < 1))
    throw new Error('The clip limit must be a positive whole number.');
  if (request.format !== 'wav' && request.format !== 'flac') throw new Error('Choose WAV or FLAC.');
  return {
    models,
    listPath: request.listPath.trim(),
    priorities,
    variations: request.variations,
    maxClips: request.maxClips,
    format: request.format,
  };
}

/** Arguments for `sound_effects_cli.py generate`. */
export function buildGenerateArgs(request: SoundEffectsRequest, settings: SoundEffectsSettings): string[] {
  const args = [
    'generate',
    '--root',
    settings.root,
    '--model',
    request.model,
    '--prompt',
    request.prompt,
    '--duration',
    String(request.durationSeconds),
    '--variations',
    String(request.variations),
    '--format',
    request.format,
    '--out',
    settings.outputDirectory,
    '--wait-ready',
    '600',
  ];
  if (request.negativePrompt) args.push('--negative', request.negativePrompt);
  if (request.seed !== undefined) args.push('--seed', String(request.seed));
  if (request.name) args.push('--name', request.name);
  return args;
}

/** Arguments for `sound_effects_cli.py batch` (one folder per model below the output directory). */
export function buildBatchArgs(request: SoundEffectsBatchRequest, settings: SoundEffectsSettings): string[] {
  const args = [
    'batch',
    '--root',
    settings.root,
    '--list',
    request.listPath,
    '--model',
    request.models.join(','),
    '--format',
    request.format,
    '--out',
    settings.outputDirectory,
    '--wait-ready',
    '1800',
  ];
  if (request.priorities.length) args.push('--priority', request.priorities.join(','));
  if (request.variations) args.push('--variations', String(request.variations));
  if (request.maxClips) args.push('--max-clips', String(request.maxClips));
  return args;
}

/** Parses one output line of the CLI. Lines without the `VOICY_JSON:` prefix are plain log lines. */
export function parseSoundEffectsLine(line: string): SoundEffectsEvent | undefined {
  const text = line.trim();
  if (!text) return undefined;
  if (!text.startsWith('VOICY_JSON:')) return { type: 'log', message: text };
  try {
    const payload = JSON.parse(text.slice('VOICY_JSON:'.length)) as SoundEffectsEvent;
    if (!payload || typeof payload !== 'object' || typeof payload.type !== 'string')
      return { type: 'log', message: text };
    return payload;
  } catch {
    return { type: 'log', message: text };
  }
}

/** Splits streamed stdout into whole lines; returns the lines and the unfinished remainder. */
export function splitStreamLines(buffer: string, chunk: string): { lines: string[]; rest: string } {
  const parts = `${buffer}${chunk}`.split(/\r?\n/);
  const rest = parts.pop() ?? '';
  return { lines: parts, rest };
}

/** A message a person can act on, from the CLI's exit code or error code. */
export function describeSoundEffectsFailure(
  exitCode: number | undefined,
  error: string,
  model?: SoundEffectsModelId
): string {
  const title = model ? findSoundEffectsModel(model).title : 'The model';
  if (exitCode === SOUND_EFFECTS_EXIT_CODES.gated)
    return `${title} is gated on Hugging Face. Sign in at huggingface.co yourself, accept its licence on the model page, run "huggingface-cli login" in its environment (see Documentation › Sound effects), then press Download again. Voicy never signs in for you.`;
  if (exitCode === SOUND_EFFECTS_EXIT_CODES.notInstalled)
    return error || `${title} is not installed yet. Press Install, then Download, before generating.`;
  if (
    /LocalEntryNotFoundError|cannot find the requested files in the local cache|HF_HUB_OFFLINE|Failed to download file/i.test(
      error
    )
  )
    return `${title} could not load a required model file from the local cache. Use Repair download in the Model panel while connected to the internet, then generate again.`;
  if (exitCode === SOUND_EFFECTS_EXIT_CODES.watchdog && /free RAM/i.test(error))
    return `Stopped because system memory is low: ${error}. Close memory-heavy applications and try again.`;
  if (exitCode === SOUND_EFFECTS_EXIT_CODES.watchdog)
    return `Stopped to protect the GPU: ${error || 'the watchdog saw a problem'}. Let the card cool down before trying again.`;
  if (exitCode === SOUND_EFFECTS_EXIT_CODES.gpuNotReady)
    return `The GPU is busy or too warm: ${error}. Close other GPU programs or wait, then try again.`;
  return error || `${title} failed${exitCode === undefined ? '' : ` (exit ${exitCode})`}.`;
}

/** Overall percent for a batch over several models, from the per-model worker progress. */
export function batchPercent(modelIndex: number, modelCount: number, modelPercent: number): number {
  if (modelCount <= 0) return 0;
  const clamped = Math.max(0, Math.min(100, modelPercent));
  return Math.round(((modelIndex + clamped / 100) / modelCount) * 100);
}
