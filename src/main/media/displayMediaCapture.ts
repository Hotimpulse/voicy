import { desktopCapturer, session, webContents, type Session, type WebContents } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const AUTHORIZATION_TTL_MS = 15_000;

export class DisplayMediaCapturePolicy {
  private readonly authorizedUntil = new Map<number, number>();

  constructor(private readonly targetSession: Session = session.defaultSession) {}

  configure(): void {
    this.targetSession.setDisplayMediaRequestHandler((request, callback) => {
      const frame = request.frame;
      const requestingContents = frame ? webContents.fromFrame(frame) : undefined;
      const webContentsId = requestingContents?.id;
      if (
        !frame ||
        webContentsId === undefined ||
        !isLocalVoicyUrl(frame.url) ||
        !this.consumeAuthorization(webContentsId)
      ) {
        callback({});
        return;
      }

      if (!request.videoRequested) {
        callback({});
        return;
      }

      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => {
          if (!sources.length || frame.isDestroyed() || !isLocalVoicyUrl(frame.url)) {
            callback({});
            return;
          }
          callback({
            video: sources[0],
            audio: request.audioRequested ? 'loopback' : undefined,
          });
        })
        .catch((error: unknown) => {
          console.error('Could not enumerate display-capture sources', error);
          callback({});
        });
    });
  }

  authorize(webContents: WebContents): void {
    if (!isLocalVoicyUrl(webContents.getURL()))
      throw new Error('Desktop capture can only be requested by the Voicy renderer.');
    this.authorizedUntil.set(webContents.id, Date.now() + AUTHORIZATION_TTL_MS);
  }

  release(webContents: WebContents): void {
    this.authorizedUntil.delete(webContents.id);
  }

  private consumeAuthorization(webContentsId: number): boolean {
    const expiresAt = this.authorizedUntil.get(webContentsId);
    this.authorizedUntil.delete(webContentsId);
    return expiresAt !== undefined && expiresAt >= Date.now();
  }
}

function isLocalVoicyUrl(value: string): boolean {
  const rendererUrl = process.env.ELECTRON_RENDERER_URL;
  if (rendererUrl) {
    try {
      return new URL(value).origin === new URL(rendererUrl).origin;
    } catch {
      return false;
    }
  }

  try {
    const actual = new URL(value);
    const expected = new URL(pathToFileURL(join(__dirname, '../renderer/index.html')).toString());
    return actual.protocol === 'file:' && actual.pathname === expected.pathname;
  } catch {
    return false;
  }
}
