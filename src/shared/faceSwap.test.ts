import { describe, expect, it } from 'vitest';
import { validateFaceSwapRequest } from './faceSwap';

const request = {
  sourcePath: 'C:\\portrait with spaces.jpg',
  targetPath: 'C:\\clip.mp4',
  model: 'hyperswap_1a_256',
  selection: 'reference',
  facePosition: 0,
  startSeconds: 0,
  preview: true,
  pixelBoost: 256,
};

describe('face swap input at the IPC boundary', () => {
  it('accepts a preview without altering paths with spaces', () => {
    expect(validateFaceSwapRequest(request)).toEqual(request);
  });
  it.each([
    { model: '--help' },
    { selection: 'unsupported' },
    { sourcePath: 'bad\0path' },
    { targetPath: '' },
    { facePosition: -1 },
    { facePosition: 0.1 },
    { facePosition: 100 },
    { startSeconds: Infinity },
    { startSeconds: NaN },
    { startSeconds: -2 },
    { preview: 'true' },
    { pixelBoost: 128 },
  ])('rejects invalid options %j before starting a process', (patch) => {
    expect(() => validateFaceSwapRequest({ ...request, ...patch })).toThrow();
  });
});
