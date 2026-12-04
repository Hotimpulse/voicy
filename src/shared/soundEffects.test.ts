import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SOUND_EFFECTS_MODELS,
  batchPercent,
  buildBatchArgs,
  buildGenerateArgs,
  describeSoundEffectsFailure,
  parseSoundEffectsLine,
  splitStreamLines,
  validateSoundEffectsBatchRequest,
  validateSoundEffectsRequest,
} from './soundEffects';

const settings = { root: 'G:\\models\\audio', outputDirectory: 'D:\\out' };
const resources = join(__dirname, '..', '..', 'resources');

describe('sound effects catalog', () => {
  it('offers the three local models with their licences and a requirements file each', () => {
    expect(SOUND_EFFECTS_MODELS.map((model) => model.id)).toEqual(['mmaudio', 'audiogen', 'stable-audio-open']);
    const catalog = JSON.parse(readFileSync(join(resources, 'sound-effects-models.json'), 'utf-8')) as {
      models: { id: string; requirements: string; licence: string }[];
    };
    for (const model of catalog.models) {
      expect(model.licence.length).toBeGreaterThan(10);
      expect(existsSync(join(resources, model.requirements))).toBe(true);
    }
    expect(existsSync(join(resources, 'sound_effects_cli.py'))).toBe(true);
    expect(existsSync(join(resources, 'sound_effects_worker.py'))).toBe(true);
  });

  it('marks only Stable Audio Open as gated and only AudioGen without negative prompts', () => {
    expect(SOUND_EFFECTS_MODELS.filter((model) => model.gated).map((model) => model.id)).toEqual(['stable-audio-open']);
    expect(SOUND_EFFECTS_MODELS.filter((model) => !model.supportsNegativePrompt).map((model) => model.id)).toEqual([
      'audiogen',
    ]);
  });
});

describe('sound effects requests', () => {
  const valid = {
    model: 'mmaudio',
    prompt: '  campfire crackle  ',
    negativePrompt: 'music',
    durationSeconds: 4,
    variations: 2,
    format: 'wav',
  };

  it('trims a valid request', () => {
    expect(validateSoundEffectsRequest(valid)).toMatchObject({ prompt: 'campfire crackle', negativePrompt: 'music' });
  });

  it('drops the negative prompt for a model without one', () => {
    expect(validateSoundEffectsRequest({ ...valid, model: 'audiogen' }).negativePrompt).toBe('');
  });

  it('rejects unknown models, empty prompts and durations outside the model range', () => {
    expect(() => validateSoundEffectsRequest({ ...valid, model: 'other' })).toThrow(/Choose MMAudio/);
    expect(() => validateSoundEffectsRequest({ ...valid, prompt: '   ' })).toThrow(/Describe/);
    expect(() => validateSoundEffectsRequest({ ...valid, model: 'audiogen', durationSeconds: 30 })).toThrow(/1 to 10/);
    expect(() => validateSoundEffectsRequest({ ...valid, variations: 0 })).toThrow(/1 to 8/);
    expect(() => validateSoundEffectsRequest({ ...valid, seed: -1 })).toThrow(/seed/);
  });

  it('builds the command line the headless CLI accepts', () => {
    const args = buildGenerateArgs(validateSoundEffectsRequest({ ...valid, seed: 42 }), settings);
    expect(args.slice(0, 5)).toEqual(['generate', '--root', settings.root, '--model', 'mmaudio']);
    expect(args).toContain('--negative');
    expect(args[args.indexOf('--seed') + 1]).toBe('42');
    expect(args[args.indexOf('--out') + 1]).toBe(settings.outputDirectory);
  });

  it('validates and builds batches with one folder per model', () => {
    const request = validateSoundEffectsBatchRequest({
      models: ['audiogen', 'mmaudio', 'audiogen'],
      listPath: 'X:\\sound-list.json',
      priorities: ['P1', 'P9'],
      maxClips: 6,
      format: 'flac',
    });
    expect(request.models).toEqual(['audiogen', 'mmaudio']);
    expect(request.priorities).toEqual(['P1']);
    const args = buildBatchArgs(request, settings);
    expect(args[args.indexOf('--model') + 1]).toBe('audiogen,mmaudio');
    expect(args[args.indexOf('--max-clips') + 1]).toBe('6');
    expect(() => validateSoundEffectsBatchRequest({ ...request, listPath: 'list.txt' })).toThrow(/\.json/);
    expect(() => validateSoundEffectsBatchRequest({ ...request, models: [] })).toThrow(/at least one/);
  });
});

describe('sound effects output parsing', () => {
  it('reads worker JSON lines and keeps other lines as logs', () => {
    expect(parseSoundEffectsLine('VOICY_JSON:{"type":"progress","percent":40,"message":"x"}')).toEqual({
      type: 'progress',
      percent: 40,
      message: 'x',
    });
    expect(parseSoundEffectsLine('Downloading torch')).toEqual({ type: 'log', message: 'Downloading torch' });
    expect(parseSoundEffectsLine('VOICY_JSON:{broken')).toEqual({ type: 'log', message: 'VOICY_JSON:{broken' });
    expect(parseSoundEffectsLine('   ')).toBeUndefined();
  });

  it('joins lines split across stdout chunks', () => {
    const first = splitStreamLines('', 'VOICY_JSON:{"type":"lo');
    expect(first.lines).toEqual([]);
    const second = splitStreamLines(first.rest, 'g","message":"a"}\r\nnext');
    expect(second.lines).toEqual(['VOICY_JSON:{"type":"log","message":"a"}']);
    expect(second.rest).toBe('next');
  });

  it('explains gated, missing and watchdog failures in words a person can act on', () => {
    expect(describeSoundEffectsFailure(6, '', 'stable-audio-open')).toMatch(/gated.*never signs in/);
    expect(describeSoundEffectsFailure(7, '', 'audiogen')).toMatch(/AudioGen medium is not installed/);
    expect(describeSoundEffectsFailure(5, 'GPU core 85 C > 83 C')).toMatch(/protect the GPU: GPU core 85 C/);
    expect(describeSoundEffectsFailure(5, 'free RAM 5.9 GB < 6.0 GB')).toMatch(
      /system memory is low.*Close memory-heavy/
    );
    expect(describeSoundEffectsFailure(1, 'boom')).toBe('boom');
  });

  it('explains offline cache failures and preserves the missing file details', () => {
    expect(
      describeSoundEffectsFailure(
        1,
        'LocalEntryNotFoundError: cannot find the requested files in the local cache',
        'mmaudio'
      )
    ).toMatch(/MMAudio.*Repair download/);
    expect(describeSoundEffectsFailure(7, 'Missing vocoder: bigvgan_generator.pt', 'mmaudio')).toBe(
      'Missing vocoder: bigvgan_generator.pt'
    );
  });

  it('spreads batch progress over the chosen models', () => {
    expect(batchPercent(0, 2, 50)).toBe(25);
    expect(batchPercent(1, 2, 100)).toBe(100);
    expect(batchPercent(0, 0, 50)).toBe(0);
  });
});
