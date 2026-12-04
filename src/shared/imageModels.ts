import type { ThumbnailImageModel } from './types';

export const thumbnailImageModels = [
  { id: 'minimax-h3-image-int8', label: 'MiniMax H3 Image · INT8 · Local' },
  { id: 'qwen-image-2.1-int8', label: 'Qwen Image 2.1 Turbo · INT8 · Local' },
  { id: 'gpt-image-2', label: 'GPT Image 2 · API' },
] as const;
export const thumbnailImageModelLabel = (id: ThumbnailImageModel): string =>
  thumbnailImageModels.find((model) => model.id === id)?.label ?? id;
