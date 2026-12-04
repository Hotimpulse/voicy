import type { ThumbnailLayer } from './types';

// Keep generation labels in exported PNG metadata without drawing over the image.
export async function withImageProvenance(png: Blob, layers: ThumbnailLayer[]): Promise<Blob> {
  const generation = layers
    .filter((layer) => layer.visible && layer.generation)
    .map((layer) => ({ layer: layer.name, ...layer.generation }));
  if (!generation.length) return png;
  const bytes = new Uint8Array(await png.arrayBuffer());
  const end = bytes.length - 12;
  if (end < 8 || new TextDecoder().decode(bytes.slice(end + 4, end + 8)) !== 'IEND')
    throw new Error('Invalid PNG export.');
  const payload = new TextEncoder().encode('VoicyGeneration\0' + JSON.stringify(generation));
  const chunk = new Uint8Array(payload.length + 12);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, payload.length);
  chunk.set(new TextEncoder().encode('tEXt'), 4);
  chunk.set(payload, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, chunk.length - 4)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  view.setUint32(chunk.length - 4, (crc ^ 0xffffffff) >>> 0);
  return new Blob([bytes.slice(0, end), chunk, bytes.slice(end)], { type: 'image/png' });
}
