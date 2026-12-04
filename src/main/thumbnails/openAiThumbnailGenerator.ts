import type { ThumbnailLayer } from '../../shared/types';

export const FACE_PROMPTS = [
  'genuinely shocked, eyes wide, open-mouth reaction',
  'confident grin with one hand pointing',
  'curious and skeptical, raised eyebrow',
  'celebrating a big win, both hands visible',
  'intense focus, leaning slightly forward',
  'friendly excited smile, open hand gesture',
];

export function generateLocalTitleSuggestions(script: string): string[] {
  const source = script.replace(/\s+/g, ' ').trim();
  const words = source.match(/[A-Za-z0-9][A-Za-z0-9'-]*/g) ?? [];
  const meaningful = words.filter((word) => word.length > 3).slice(0, 8);
  const subject = meaningful.slice(0, 3).join(' ').toUpperCase() || 'THIS IDEA';
  const hook = meaningful.slice(3, 6).join(' ').toUpperCase() || 'CHANGES EVERYTHING';
  return [
    `${subject}: THE TRUTH`,
    `I DIDN'T EXPECT ${hook}`,
    `THE ${subject} SECRET`,
    `THIS CHANGES ${subject}`,
    `STOP DOING ${subject}`,
    `THE BIG ${subject} MISTAKE`,
    `${subject} IN 10 MINUTES`,
    `WHY ${hook}`,
    `THE FASTEST ${subject} FIX`,
    `NOBODY TELLS YOU THIS`,
  ];
}

export async function generateFaceVariations(
  apiKey: string,
  referenceDataUrl: string,
  signal?: AbortSignal,
  onProgress?: (completed: number, total: number) => void
): Promise<ThumbnailLayer[]> {
  const reference = dataUrlToBlob(referenceDataUrl);
  const layers: ThumbnailLayer[] = [];
  for (const [index, emotion] of FACE_PROMPTS.entries()) {
    if (signal?.aborted) throw new Error('Face generation cancelled');
    const form = new FormData();
    form.append('model', 'gpt-image-2');
    form.append('image', reference, 'face-reference.png');
    form.append('size', '1024x1536');
    form.append('quality', 'medium');
    form.append('output_format', 'png');
    form.append(
      'prompt',
      `Use the supplied person as the identity reference. Create a photorealistic, well-lit upper-body creator portrait with a transparent or plain studio backdrop: ${emotion}. Preserve the person's identity and facial features. Keep both face and upper torso entirely in frame, facing camera. No text, logo, watermark, extra people, props, or cropped head.`
    );
    const requestController = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      requestController.abort();
    }, 5 * 60_000);
    const forwardAbort = (): void => requestController.abort();
    signal?.addEventListener('abort', forwardAbort, { once: true });
    try {
      const response = await fetch('https://api.openai.com/v1/images/edits', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
        signal: requestController.signal,
      });
      if (!response.ok) throw new Error(await readOpenAiError(response));
      const payload = (await response.json()) as { data?: Array<{ b64_json?: string }> };
      const image = payload.data?.[0]?.b64_json;
      if (!image) throw new Error('The image service returned no variation.');
      layers.push({
        id: crypto.randomUUID(),
        kind: 'face',
        generation: { model: 'gpt-image-2', prompt: emotion, createdAt: new Date().toISOString() },
        name: `Face: ${emotion.split(',')[0]}`,
        visible: true,
        x: 57,
        y: 17,
        width: 36,
        height: 70,
        rotation: 0,
        imageDataUrl: `data:image/png;base64,${image}`,
      });
      onProgress?.(layers.length, FACE_PROMPTS.length);
    } catch (error) {
      if (signal?.aborted) throw new Error('Face generation cancelled');
      if (timedOut) throw new Error('Face generation timed out after 5 minutes.');
      throw error;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', forwardAbort);
    }
  }
  return layers;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) throw new Error('The reference image is invalid.');
  const bytes = Buffer.from(match[2], 'base64');
  return new Blob([bytes], { type: match[1] });
}

async function readOpenAiError(response: Response): Promise<string> {
  const fallback = `Image generation failed (${response.status}).`;
  try {
    const payload = (await response.json()) as { error?: { message?: string } };
    return payload.error?.message ?? fallback;
  } catch {
    return fallback;
  }
}
