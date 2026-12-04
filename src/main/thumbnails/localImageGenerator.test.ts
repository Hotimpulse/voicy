import { expect, test } from 'vitest';
import { assertLocalImageModel, generateLocalImage } from './localImageGenerator';

test.each(['minimax-h3-image-int8', 'qwen-image-2.1-int8'] as const)(
  'returns an image labeled with the selected %s model',
  async (model) => {
    let submission: {
      client_id: string;
      prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    };
    const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const request: typeof fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path === '/object_info')
        return Response.json(
          Object.fromEntries(
            [
              'UNETLoader',
              'CLIPLoader',
              'VAELoader',
              'MiniMaxH3ImageConditioning',
              'BasicGuider',
              'RandomNoise',
              'KSamplerSelect',
              'BasicScheduler',
              'SamplerCustomAdvanced',
              'VAEDecodeTiled',
              'SaveImage',
              'ViggleTurboLora',
              'TextEncodeQwenImage21',
              'EmptyLatentImage',
              'ViggleTurboSigmas',
              'VAEDecode',
            ].map((name) => [name, {}])
          )
        );
      if (path === '/prompt') {
        submission = JSON.parse(String(init?.body));
        return Response.json({ prompt_id: 'test-job' });
      }
      if (path === '/history/test-job')
        return Response.json({
          'test-job': {
            prompt: [0, 'test-job', submission.prompt, { client_id: submission.client_id }, ['13']],
            status: { completed: true, status_str: 'success' },
            outputs: {
              '13': {
                images: [{ filename: `${submission.client_id}_00001_.png`, subfolder: 'voicy', type: 'output' }],
              },
            },
          },
        });
      if (path === '/view') return new Response(png);
      throw new Error(`Unexpected path ${path}`);
    };
    const layer = await generateLocalImage('A red sailboat', model, undefined, undefined, request);
    expect(layer).toMatchObject({
      kind: 'image',
      imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      generation: { model, prompt: 'A red sailboat' },
    });
    expect(submission!.prompt['1']!.inputs.unet_name).toBe(
      model === 'minimax-h3-image-int8'
        ? 'minimax_h3_image_pruned_int8_convrot.safetensors'
        : 'qwen_image_2.1_int8_convrot.safetensors'
    );
  }
);

test('rejects unknown models and gives a useful stopped-engine error', async () => {
  expect(assertLocalImageModel('minimax-h3-image-int8')).toBe('minimax-h3-image-int8');
  expect(() => assertLocalImageModel('arbitrary-model')).toThrow('supported local image model');
  await expect(
    generateLocalImage('A sailboat', 'minimax-h3-image-int8', undefined, undefined, async () => {
      throw new Error('Offline');
    })
  ).rejects.toThrow('Start ComfyUI in Home Automation');
});
