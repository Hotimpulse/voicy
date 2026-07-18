import { BrowserWindow, screen } from "electron";
import { join } from "node:path";
import type { ConfigStore } from "../config/configStore";
import type { ChatTtsStatus, DictationState, DownloadProgress, JobSnapshot, MusicLoopProgress, RecordingCommand, RoughCutProgress, VideoSubtitleProgress } from "../../shared/types";

export class WindowManager {
  private overlayWindow?: BrowserWindow;
  private settingsWindow?: BrowserWindow;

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
      backgroundColor: "#00000000",
      alwaysOnTop: true,
      resizable: false,
      skipTaskbar: true,
      focusable: true,
      hasShadow: false,
      webPreferences: {
        preload: join(__dirname, "../preload/index.js"),
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    this.overlayWindow.setAlwaysOnTop(true, "screen-saver");
    this.overlayWindow.on("moved", () => this.persistOverlayPosition());
    this.overlayWindow.on("closed", () => {
      this.overlayWindow = undefined;
    });

    await this.load(this.overlayWindow, "overlay");
    return this.overlayWindow;
  }

  async createSettingsWindow(show: boolean): Promise<BrowserWindow> {
    if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
      if (show) {
        this.settingsWindow.maximize();
        this.settingsWindow.show();
      }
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
      title: "Voicy Settings",
      backgroundColor: "#0f1117",
      autoHideMenuBar: true,
      show,
      webPreferences: {
        preload: join(__dirname, "../preload/index.js"),
        contextIsolation: true,
        nodeIntegration: false
      }
    });
    this.settingsWindow.setMenuBarVisibility(false);
    this.settingsWindow.maximize();

    this.settingsWindow.on("close", (event) => {
      if (!this.settingsWindow?.isVisible()) return;
      event.preventDefault();
      this.settingsWindow?.hide();
    });

    this.settingsWindow.on("closed", () => {
      this.settingsWindow = undefined;
    });

    await this.load(this.settingsWindow, "settings");
    return this.settingsWindow;
  }

  async createProgressWindow(): Promise<BrowserWindow> {
    const window = await this.createSettingsWindow(true);
    await this.load(window, "progress");
    return window;
  }

  async createVideoSubtitlesWindow(): Promise<BrowserWindow> {
    const window = await this.createSettingsWindow(true);
    await this.load(window, "video-subtitles");
    return window;
  }

  async createRoughCutWindow(): Promise<BrowserWindow> {
    const window = await this.createSettingsWindow(true);
    await this.load(window, "rough-cut");
    return window;
  }

  async createMusicLoopWindow(): Promise<BrowserWindow> {
    const window = await this.createSettingsWindow(true);
    await this.load(window, "music-loop");
    return window;
  }

  async createChatTtsWindow(): Promise<BrowserWindow> {
    const window = await this.createSettingsWindow(true);
    await this.load(window, "chat-tts");
    return window;
  }

  sendState(state: DictationState): void {
    this.overlayWindow?.webContents.send("dictation:state", state);
    this.settingsWindow?.webContents.send("dictation:state", state);
  }

  sendRecordingCommand(command: RecordingCommand): void {
    this.overlayWindow?.webContents.send("recording:command", command);
  }

  sendDownloadProgress(progress: DownloadProgress): void {
    this.settingsWindow?.webContents.send("models:download-progress", progress);
  }

  sendVideoSubtitleProgress(progress: VideoSubtitleProgress): void {
    this.settingsWindow?.webContents.send("video-subtitles:progress", progress);
  }

  sendRoughCutProgress(progress: RoughCutProgress): void {
    this.settingsWindow?.webContents.send("rough-cut:progress", progress);
  }

  sendMusicLoopProgress(progress: MusicLoopProgress): void {
    this.settingsWindow?.webContents.send("music-loop:progress", progress);
  }

  sendChatTtsStatus(status: ChatTtsStatus): void {
    this.settingsWindow?.webContents.send("chat-tts:status", status);
  }

  sendJob(job: JobSnapshot): void {
    this.settingsWindow?.webContents.send("jobs:update", job);
  }

  moveOverlayBy(deltaX: number, deltaY: number): void {
    if (!this.overlayWindow || this.overlayWindow.isDestroyed()) return;
    const [x, y] = this.overlayWindow.getPosition();
    this.overlayWindow.setPosition(Math.round(x + deltaX), Math.round(y + deltaY), false);
  }

  private async load(window: BrowserWindow, hash: string): Promise<void> {
    if (process.env.ELECTRON_RENDERER_URL) {
      await window.loadURL(`${process.env.ELECTRON_RENDERER_URL}#${hash}`);
    } else {
      await window.loadFile(join(__dirname, "../renderer/index.html"), { hash });
    }
  }

  private async persistOverlayPosition(): Promise<void> {
    if (!this.overlayWindow) return;
    const [x, y] = this.overlayWindow.getPosition();
    await this.configStore.patch({ key: "overlay", value: { x, y } });
  }
}
