import { describe, expect, it } from 'vitest';
import { calculateRms, encodeWav16, resampleLinear } from './streamingDictationTranscriber';

describe('streaming dictation audio helpers', () => {
  it('resamples 48 kHz chunks to the Whisper 16 kHz rate', () => {
    const source = new Float32Array(480);
    for (let index = 0; index < source.length; index += 1) source[index] = Math.sin(index / 12);

    const result = resampleLinear(source, 48_000, 16_000);

    expect(result).toHaveLength(160);
    expect(result.some((sample) => sample !== 0)).toBe(true);
  });

  it('encodes a valid mono PCM WAV for whisper-server', () => {
    const wav = encodeWav16(new Float32Array([0, 0.5, -0.5, 1, -1]));
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
    const ascii = (offset: number, length: number): string =>
      String.fromCharCode(...wav.slice(offset, offset + length));

    expect(ascii(0, 4)).toBe('RIFF');
    expect(ascii(8, 4)).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(10);
  });

  it('uses RMS energy for the live speech gate', () => {
    expect(calculateRms(new Float32Array(160))).toBe(0);
    expect(calculateRms(new Float32Array(160).fill(0.01))).toBeCloseTo(0.01, 5);
  });
});
