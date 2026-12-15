import { it, expect, vi } from 'vitest';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { characterReplacementGraph, missingCharacterNodes, type NodeRegistry } from './characterReplacementGraph';
import { CharacterReplacementService } from './characterReplacementService';
import { defaultConfig } from '../../shared/defaultConfig';
import { ProcessRunner } from '../jobs/processRunner';
vi.mock('electron', () => ({ app: { getPath: () => '', getAppPath: () => process.cwd(), isPackaged: false } }));

it.runIf(process.env.VOICY_CHARACTER_LIVE === '1')('matches the live local ComfyUI node interfaces', async () => {
  const info = (await fetch('http://127.0.0.1:8188/object_info').then((response) => response.json())) as NodeRegistry;
  expect(missingCharacterNodes(info)).toEqual([]);
  const graph = characterReplacementGraph(
    {
      sourcePath: '',
      targetPath: '',
      startSeconds: 0,
      durationSeconds: 5,
      resolution: '480p',
      seed: 0,
      preview: true,
      includeHats: true,
      useSourceAudio: false,
    },
    'schema-check',
    'fixture.png',
    'fixture.mp4'
  );
  const fileInputs = new Set(['image', 'video', 'unet_name', 'clip_name', 'vae_name', 'lora_name', 'ckpt_name']);
  for (const [id, node] of Object.entries(graph)) {
    const schema = info[node.class_type];
    for (const [name, field] of Object.entries(schema.input?.required ?? {})) {
      const supplied =
        node.inputs[name] !== undefined || Object.keys(node.inputs).some((key) => key.startsWith(name + '.'));
      expect(supplied, `${id} ${node.class_type}.${name} is required`).toBe(true);
      if (!fileInputs.has(name) && !Array.isArray(node.inputs[name]) && Array.isArray(field) && Array.isArray(field[0]))
        expect(field[0], `${id} ${node.class_type}.${name}`).toContain(node.inputs[name]);
    }
  }
});

it.runIf(process.env.VOICY_CHARACTER_RENDER === '1')(
  'renders a real local H3 preview with provenance',
  async () => {
    const sourcePath = process.env.VOICY_CHARACTER_PICTURE!,
      targetPath = process.env.VOICY_CHARACTER_VIDEO!;
    expect(sourcePath).toBeTruthy();
    expect(targetPath).toBeTruthy();
    const directory = join(process.cwd(), 'tmp', 'character-live');
    await mkdir(directory, { recursive: true });
    const service = new CharacterReplacementService(directory);
    let status = await service.getStatus();
    if (!status.connected && process.env.VOICY_CHARACTER_START === '1') status = await service.startEngine();
    expect(status.ready, status.diagnostic).toBe(true);
    expect(status.memoryProtection?.protected).toBe(true);
    const duration = Number(process.env.VOICY_CHARACTER_DURATION ?? 3);
    let minimumAvailableRam = Infinity;
    const monitor = setInterval(() => {
      void service.getProgress().then((progress) => {
        if (progress.memoryProtection?.availableBytes)
          minimumAvailableRam = Math.min(minimumAvailableRam, progress.memoryProtection.availableBytes);
      });
    }, 1000);
    try {
      let previousMessage = '';
      let previousPercent = -1;
      const result = await service.generate(
        {
          sourcePath,
          targetPath,
          startSeconds: 0,
          durationSeconds: duration,
          resolution: '480p',
          seed: 42,
          preview: duration <= 3,
          includeHats: false,
          useSourceAudio: true,
        },
        defaultConfig,
        {
          id: 'real-preview',
          signal: new AbortController().signal,
          update: (message, percent) => {
            if (message !== previousMessage || (percent ?? 0) - previousPercent >= 2) {
              console.log(percent?.toFixed(1), message);
              previousMessage = message;
              previousPercent = percent ?? 0;
            }
          },
        }
      );
      expect((await readFile(result.outputPath)).length).toBeGreaterThan(10000);
      expect(JSON.parse(await readFile(result.metadataPath, 'utf8'))).toMatchObject({
        preview: duration <= 3,
        engine: 'Openjutsu / MiniMax H3',
      });
      expect(Number.isFinite(minimumAvailableRam)).toBe(true);
      expect(minimumAvailableRam).toBeGreaterThan(2 * 1024 ** 3);
      const inspected = await new ProcessRunner().run({
        command: 'ffprobe',
        category: 'verify stitched character video',
        args: [
          '-v',
          'error',
          '-show_entries',
          'format=duration:stream=codec_type,nb_frames',
          '-of',
          'json',
          result.outputPath,
        ],
        timeoutMs: 15000,
      });
      const media = JSON.parse(inspected.stdout);
      expect(Number(media.format.duration)).toBeCloseTo(duration, 1);
      expect(Number(media.streams.find((stream: any) => stream.codec_type === 'video').nb_frames)).toBe(
        Math.round(duration * 24)
      );
      await writeFile(
        join(directory, 'verified-render.json'),
        JSON.stringify({ result, minimumAvailableRam, media }, null, 2)
      );
      console.log('Minimum observed available RAM GiB:', (minimumAvailableRam / 1024 ** 3).toFixed(2));
      console.log('Verified local preview:', result.outputPath);
    } finally {
      clearInterval(monitor);
    }
  },
  6 * 60 * 60_000
);
