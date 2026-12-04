import { expect, test } from 'vitest';
import { crc32 } from 'node:zlib';
import { withImageProvenance } from './imageProvenance';
import type { ThumbnailLayer } from './types';

test('PNG exports retain per-image model labels and preserve the original pixels', async () => {
  const original = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jibsAAAAASUVORK5CYII=',
    'base64'
  );
  const layer: ThumbnailLayer = {
    id: 'one',
    kind: 'image',
    name: 'Sailboat',
    visible: true,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    generation: { model: 'minimax-h3-image-int8', prompt: 'A red sailboat', createdAt: '2026-11-28T18:00:00.000Z' },
  };
  const output = Buffer.from(await (await withImageProvenance(new Blob([original]), [layer])).arrayBuffer());
  expect(output.subarray(0, original.length - 12)).toEqual(original.subarray(0, original.length - 12));
  const start = original.length - 12;
  const size = output.readUInt32BE(start);
  expect(output.subarray(start + 4, start + 8).toString()).toBe('tEXt');
  expect(output.subarray(start + 8, start + 8 + size).toString()).toBe(
    'VoicyGeneration\0[{"layer":"Sailboat","model":"minimax-h3-image-int8","prompt":"A red sailboat","createdAt":"2026-11-28T18:00:00.000Z"}]'
  );
  expect(output.readUInt32BE(start + 8 + size)).toBe(crc32(output.subarray(start + 4, start + 8 + size)));
  expect(output.subarray(-12)).toEqual(original.subarray(-12));
});
