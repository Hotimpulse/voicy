import { app, BrowserWindow, screen, shell } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ConfigStore } from '../config/configStore';
import type {
  ChatTtsStatus,
  DictationState,
  DownloadProgress,
  JobSnapshot,
  MusicLoopProgress,
  RecordingCommand,
  RoughCutProgress,
  UpdateStatus,
  VideoSubtitleProgress,
} from '../../shared/types';

export class WindowManager {
  private overlayWindow?: BrowserWindow;
  private settingsWindow?: BrowserWindow;
  private quitting = false;

  constructor(private readonly configStore: ConfigStore) {}

  async createOverlayWindow(): Promise<BrowserWindow> {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) {
      return this.overlayWindow;
    }

    const config = this.configStore.get();
    const display = screen.getPrimaryDisplay().workArea;
    const width = 196;
    const height = 76;
    const x = config.overlay.x ?? display.x + display.width - width - 28;
    const y = config.overlay.y ?? display.y + 28;

    this.overlayWindow = new BrowserWindow({
      width,
      height,
      x,
      y,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      alwaysOnTop: true,
      resizable: false,
      skipTaskbar: true,
      icon: getVoicyWindowIcon(),
      // The card must never take focus away from the text field that the user
      // planted the caret in before starting dictation.
      focusable: false,
      hasShadow: false,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    this.configureNavigation(this.overlayWindow);

    this.overlayWindow.setAlwaysOnTop(true, 'screen-saver');
    this.overlayWindow.on('moved', () => this.persistOverlayPosition());
    this.overlayWindow.on('closed', () => {
      this.overlayWindow = undefined;
    });

    await this.load(this.overlayWindow, 'overlay');
    return this.overlayWindow;
  }

  async toggleOverlayWindow(): Promise<void> {
    const overlayWindow = await this.createOverlayWindow();
    if (overlayWindow.isVisible()) {
      overlayWindow.hide();
      return;
    }

    overlayWindow.showInactive();
    overlayWindow.setAlwaysOnTop(true, 'screen-saver');
  }

  async createSettingsWindow(show: boolean, route = 'settings'): Promise<BrowserWindow> {
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      if (show) {
        this.settingsWindow.maximize();
        this.settingsWindow.show();
      }
      this.navigate(this.settingsWindow, route);
      return this.settingsWindow;
    }

    const display = screen.getPrimaryDisplay().workArea;
    this.settingsWindow = new BrowserWindow({
      width: display.width,
      height: display.height,
      x: display.x,
      y: display.y,
      minWidth: 840,
      minHeight: 620,
      title: 'Voicy Settings',
      backgroundColor: '#0f1117',
      icon: getVoicyWindowIcon(),
      autoHideMenuBar: true,
      show,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    this.configureNavigation(this.settingsWindow);
    this.settingsWindow.setMenuBarVisibility(false);
    this.settingsWindow.maximize();

    this.settingsWindow.on('close', (event) => {
      if (this.quitting || !this.settingsWindow?.isVisible()) return;
      event.preventDefault();
      this.settingsWindow?.hide();
    });

    this.settingsWindow.on('closed', () => {
      this.settingsWindow = undefined;
    });

    await this.load(this.settingsWindow, route);
    return this.settingsWindow;
  }

  async createDocsWindow(): Promise<BrowserWindow> {
    return this.createSettingsWindow(true, 'docs');
  }

  async createVideoSubtitlesWindow(): Promise<BrowserWindow> {
    return this.createSettingsWindow(true, 'video-subtitles');
  }

  async createRoughCutWindow(): Promise<BrowserWindow> {
    return this.createSettingsWindow(true, 'rough-cut');
  }

  async createMusicLoopWindow(): Promise<BrowserWindow> {
    return this.createSettingsWindow(true, 'music-loop');
  }

  async createChatTtsWindow(): Promise<BrowserWindow> {
    return this.createSettingsWindow(true, 'chat-tts');
  }

  async createThumbnailWindow(): Promise<BrowserWindow> {
    return this.createSettingsWindow(true, 'thumbnail');
  }

  sendState(state: DictationState): void {
    this.resizeOverlayForState(state);
    this.overlayWindow?.webContents.send('dictation:state', state);
    this.settingsWindow?.webContents.send('dictation:state', state);
  }

  sendRecordingCommand(command: RecordingCommand): void {
    this.overlayWindow?.webContents.send('recording:command', command);
  }

  sendDownloadProgress(progress: DownloadProgress): void {
    this.settingsWindow?.webContents.send('models:download-progress', progress);
  }

  sendVideoSubtitleProgress(progress: VideoSubtitleProgress): void {
    this.settingsWindow?.webContents.send('video-subtitles:progress', progress);
  }

  sendRoughCutProgress(progress: RoughCutProgress): void {
    this.settingsWindow?.webContents.send('rough-cut:progress', progress);
  }

  sendMusicLoopProgress(progress: MusicLoopProgress): void {
    this.settingsWindow?.webContents.send('music-loop:progress', progress);
  }

  sendChatTtsStatus(status: ChatTtsStatus): void {
    this.settingsWindow?.webContents.send('chat-tts:status', status);
  }

  sendJob(job: JobSnapshot): void {
    this.settingsWindow?.webContents.send('jobs:update', job);
  }

  sendUpdateStatus(status: UpdateStatus): void {
    this.settingsWindow?.webContents.send('update:status', status);
  }

  prepareForUpdate(): void {
    if (this.overlayWindow && !this.overlayWindow.isDestroyed()) this.overlayWindow.hide();
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) this.settingsWindow.hide();
  }

  beginQuit(): void {
    this.quitting = true;
  }

  moveOverlayBy(deltaX: number, deltaY: number): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return;
    const [x, y] = this.overlayWindow.getPosition();
    this.overlayWindow.setPosition(Math.round(x + deltaX), Math.round(y + deltaY), false);
  }

  private resizeOverlayForState(state: DictationState): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return;
    const expanded = state.status === 'recording' || state.status === 'processing';
    const targetWidth = expanded ? 360 : 196;
    const targetHeight = expanded ? 88 : 76;
    const [width, height] = this.overlayWindow.getSize();
    if (width === targetWidth && height === targetHeight) return;
    const [x, y] = this.overlayWindow.getPosition();
    this.overlayWindow.setBounds(
      {
        x: x + width - targetWidth,
        y,
        width: targetWidth,
        height: targetHeight,
      },
      false
    );
  }

  private async load(window: BrowserWindow, hash: string): Promise<void> {
    if (process.env.ELECTRON_RENDERER_URL) {
      await window.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`);
    } else {
      await window.loadFile(join(__dirname, '../renderer/index.html'), { hash });
    }
  }

  private navigate(window: BrowserWindow, route: string): void {
    window.webContents.send('app:navigate', route);
  }

  private configureNavigation(window: BrowserWindow): void {
    window.webContents.setWindowOpenHandler(({ url }) => {
      this.openApprovedExternalUrl(url);
      return { action: 'deny' };
    });

    const guardNavigation = (event: Electron.Event, url: string): void => {
      if (this.isRendererUrl(url)) return;
      event.preventDefault();
      this.openApprovedExternalUrl(url);
    };
    window.webContents.on('will-navigate', guardNavigation);
    window.webContents.on('will-redirect', guardNavigation);
  }

  private openApprovedExternalUrl(url: string): void {
    if (!isApprovedExternalUrl(url)) return;
    void shell.openExternal(url).catch((error: unknown) => {
      console.error('Could not open external URL', error);
    });
  }

  private isRendererUrl(url: string): boolean {
    const rendererUrl = process.env.ELECTRON_RENDERER_URL;
    if (rendererUrl) {
      try {
        return new URL(url).origin === new URL(rendererUrl).origin;
      } catch {
        return false;
      }
    }

    try {
      const actual = new URL(url);
      const expected = new URL(pathToFileURL(join(__dirname, '../renderer/index.html')).toString());
      return actual.protocol === 'file:' && actual.pathname === expected.pathname;
    } catch {
      return false;
    }
  }

  private async persistOverlayPosition(): Promise<void> {
    if (!this.overlayWindow) return;
    const [x, y] = this.overlayWindow.getPosition();
    await this.configStore.patch({ key: 'overlay', value: { x, y } });
  }
}

function getVoicyWindowIcon(): string | undefined {
  return process.platform === 'win32' ? join(app.getAppPath(), 'build', 'icon.ico') : undefined;
}

function isApprovedExternalUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (url.hostname === 'huggingface.co' || url.hostname === 'www.huggingface.co');
  } catch {
    return false;
  }
}
