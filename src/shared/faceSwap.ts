export const FACE_SWAP_VERSION = '3.9.2';
export const faceSwapModels = [
  {
    id: 'hyperswap_1a_256',
    title: 'HyperSwap A',
    description: 'Recommended starting point · 256 px',
    license: 'ResearchRAIL',
  },
  {
    id: 'hyperswap_1b_256',
    title: 'HyperSwap B',
    description: 'Alternative likeness · 256 px',
    license: 'ResearchRAIL',
  },
  {
    id: 'hyperswap_1c_256',
    title: 'HyperSwap C',
    description: 'Alternative likeness · 256 px',
    license: 'ResearchRAIL',
  },
  {
    id: 'inswapper_128_fp16',
    title: 'InSwapper FP16',
    description: 'Fast baseline · 128 px',
    license: 'Non-commercial research',
  },
] as const;
export type FaceSwapModel = (typeof faceSwapModels)[number]['id'];
export interface FaceSwapSettings {
  root: string;
  outputDirectory: string;
  pythonPath: string;
}
export interface FaceSwapStatus {
  settings: FaceSwapSettings;
  version: string;
  installed: boolean;
  cudaAvailable: boolean;
  diagnostic: string;
  models: { id: FaceSwapModel; ready: boolean }[];
}
export interface FaceSwapRequest {
  sourcePath: string;
  targetPath: string;
  model: FaceSwapModel;
  selection: 'reference' | 'one' | 'many';
  facePosition: number;
  startSeconds: number;
  preview: boolean;
  pixelBoost: 256 | 512;
}
export interface FaceSwapResult {
  outputPath: string;
  metadataPath: string;
  preview: boolean;
}

export function validateFaceSwapRequest(value: unknown): FaceSwapRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid face swap request');
  const request = value as Record<string, unknown>;
  for (const key of ['sourcePath', 'targetPath'] as const) {
    if (typeof request[key] !== 'string' || !request[key].trim() || request[key].includes('\0'))
      throw new Error(`Choose a ${key === 'sourcePath' ? 'source portrait' : 'target video'}.`);
  }
  if (!faceSwapModels.some((model) => model.id === request.model))
    throw new Error('Choose a supported face swap model.');
  if (!['reference', 'one', 'many'].includes(String(request.selection))) throw new Error('Invalid face selection.');
  if (!Number.isInteger(request.facePosition) || Number(request.facePosition) < 0 || Number(request.facePosition) > 99)
    throw new Error('Face position must be between 0 and 99.');
  if (typeof request.startSeconds !== 'number' || !Number.isFinite(request.startSeconds) || request.startSeconds < 0)
    throw new Error('Start time must be a positive number or zero.');
  if (typeof request.preview !== 'boolean') throw new Error('Invalid preview option.');
  if (request.pixelBoost !== 256 && request.pixelBoost !== 512) throw new Error('Choose 256 or 512 pixel detail.');
  return {
    sourcePath: String(request.sourcePath).trim(),
    targetPath: String(request.targetPath).trim(),
    model: request.model as FaceSwapModel,
    selection: request.selection as FaceSwapRequest['selection'],
    facePosition: Number(request.facePosition),
    startSeconds: request.startSeconds,
    preview: request.preview,
    pixelBoost: request.pixelBoost,
  };
}
