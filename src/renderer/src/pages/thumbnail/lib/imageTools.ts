import { withImageProvenance } from '../../../../../shared/imageProvenance';
import type { ThumbnailLayer, ThumbnailProject } from '../../../../../shared/types';

export function readImageFile(file: File): Promise<string> {
  if (file.size > 10 * 1024 * 1024) return Promise.reject(new Error('Choose an image smaller than 10 MB.'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Could not read image.'));
        return;
      }
      const image = new Image();
      image.onload = () =>
        image.naturalWidth * image.naturalHeight > 25_000_000
          ? reject(new Error('Choose an image with 25 megapixels or fewer.'))
          : resolve(reader.result as string);
      image.onerror = () => reject(new Error('Could not decode image.'));
      image.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Could not read image.'));
    reader.readAsDataURL(file);
  });
}

export async function removeFlatBackground(dataUrl: string): Promise<string> {
  const image = await loadImage(dataUrl);
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available.');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const sample = [pixels.data[0], pixels.data[1], pixels.data[2]];
  for (let index = 0; index < pixels.data.length; index += 4) {
    const distance = Math.hypot(
      pixels.data[index] - sample[0],
      pixels.data[index + 1] - sample[1],
      pixels.data[index + 2] - sample[2]
    );
    if (distance < 58) pixels.data[index + 3] = Math.max(0, Math.round(distance * 4.4));
  }
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/png');
}

export async function exportProjectPng(project: ThumbnailProject): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = project.width;
  canvas.height = project.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available.');
  const gradient = context.createLinearGradient(0, 0, canvas.width, canvas.height);
  gradient.addColorStop(0, '#102046');
  gradient.addColorStop(0.55, '#492052');
  gradient.addColorStop(1, '#e76150');
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const layer of project.layers.filter((item) => item.visible))
    await drawLayer(context, layer, project.width, project.height);
  const png = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed.'))), 'image/png')
  );
  return withImageProvenance(png, project.layers);
}

async function drawLayer(
  context: CanvasRenderingContext2D,
  layer: ThumbnailLayer,
  width: number,
  height: number
): Promise<void> {
  const x = (width * layer.x) / 100;
  const y = (height * layer.y) / 100;
  const w = (width * layer.width) / 100;
  const h = (height * layer.height) / 100;
  context.save();
  context.translate(x + w / 2, y + h / 2);
  context.rotate((layer.rotation * Math.PI) / 180);
  const scale = layer.scale ?? 1;
  context.scale(scale * (layer.flipX ? -1 : 1), scale * (layer.flipY ? -1 : 1));
  context.translate(-w / 2, -h / 2);
  if (layer.imageDataUrl)
    drawImageFitted(
      context,
      await loadImage(layer.imageDataUrl),
      w,
      h,
      layer.kind === 'background' ? 'cover' : 'contain'
    );
  if (layer.kind === 'text') {
    context.font = `900 ${Math.max(32, Math.round(h * 0.55))}px ${layer.fontFamily || 'Montserrat, Impact, sans-serif'}`;
    context.lineJoin = 'round';
    context.lineWidth = Math.max(3, h * 0.04);
    context.strokeStyle = '#0a0d17';
    context.fillStyle = layer.color ?? '#fff';
    (layer.text ?? '').split('\n').forEach((line, index) => {
      const lineY = ((index + 0.75) * h) / Math.max(1, (layer.text ?? '').split('\n').length);
      context.strokeText(line, 0, lineY, w);
      context.fillText(line, 0, lineY, w);
    });
  }
  if (layer.kind === 'arrow') drawArrowGlyph(context, layer.arrowStyle ?? 'curved', w, h, layer.color ?? '#ff664f');
  context.restore();
}

function drawImageFitted(
  context: CanvasRenderingContext2D,
  image: HTMLImageElement,
  width: number,
  height: number,
  fit: 'contain' | 'cover'
): void {
  const scale =
    fit === 'cover'
      ? Math.max(width / image.naturalWidth, height / image.naturalHeight)
      : Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const renderedWidth = image.naturalWidth * scale;
  const renderedHeight = image.naturalHeight * scale;
  context.drawImage(image, (width - renderedWidth) / 2, (height - renderedHeight) / 2, renderedWidth, renderedHeight);
}

function drawArrowGlyph(
  context: CanvasRenderingContext2D,
  style: NonNullable<ThumbnailLayer['arrowStyle']>,
  width: number,
  height: number,
  color: string
): void {
  const glyph = ({ curved: '↗', straight: '➜', loop: '⤴', burst: '➤' } as const)[style];
  context.font = `900 ${Math.max(20, Math.min(width, height) * 0.8)}px Arial, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.lineWidth = Math.max(2, Math.min(width, height) * 0.025);
  context.strokeStyle = '#fff';
  context.fillStyle = color;
  context.shadowColor = 'rgba(0, 0, 0, 0.3)';
  context.shadowBlur = Math.max(3, Math.min(width, height) * 0.08);
  context.shadowOffsetY = Math.max(2, Math.min(width, height) * 0.035);
  context.strokeText(glyph, width / 2, height / 2, width * 0.9);
  context.fillText(glyph, width / 2, height / 2, width * 0.9);
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not load the image.'));
    image.src = source;
  });
}

export function loadGoogleFont(fontUrl: string): string | undefined {
  const match = fontUrl.match(/[?&]family=([^:&]+)/i);
  if (!match) return undefined;
  const family = decodeURIComponent(match[1].replace(/\+/g, ' '));
  const existing = Array.from(document.querySelectorAll('link')).some((link) => link.href === fontUrl);
  if (!existing) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = fontUrl;
    document.head.append(link);
  }
  return family;
}
