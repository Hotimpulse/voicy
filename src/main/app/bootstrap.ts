import { app, desktopCapturer, globalShortcut, Menu, nativeImage, session, Tray } from "electron";
import { join } from "node:path";
import { defaultConfig } from "../../shared/defaultConfig";
import { ConfigStore } from "../config/configStore";
import { WindowManager } from "../windows/windowManager";
import { ModelManager } from "../models/modelManager";
import { RecordingStore } from "../recordings/recordingStore";
import { WhisperRuntimeManager } from "../runtime/whisperRuntimeManager";
import { LmStudioSummarizer } from "../summaries/lmStudioSummarizer";
import { DictationController } from "../dictation/dictationController";
import { HotkeyHoldMonitor } from "../hotkeys/hotkeyHoldMonitor";
import { registerIpc } from "../ipc/registerIpc";
import { MusicLoopGenerator } from "../audio/musicLoopGenerator";
import { VideoSubtitleGenerator } from "../video/videoSubtitleGenerator";
import { VideoRoughCutGenerator } from "../video/videoRoughCutGenerator";
import { ChatTtsController } from "../chatTts/chatTtsController";
import { JobManager } from "../jobs/jobManager";
import type { JobSnapshot } from "../../shared/types";

let tray: Tray | undefined;
let holdMonitor: HotkeyHoldMonitor | undefined;

const LEGACY_DEFAULT_HOTKEY = "CommandOrControl+Alt+D";
const FALLBACK_DICTATION_HOTKEYS = [
  defaultConfig.hotkey,
  "CommandOrControl+Alt+Space",
  "CommandOrControl+Shift+D"
];

export async function bootstrap(): Promise<void> {
  app.setAppUserModelId("app.voicy.desktop");
  configureDisplayMediaCapture();

  const configStore = new ConfigStore();
  const config = await configStore.load();
  const windows = new WindowManager(configStore);
  const models = new ModelManager();
  const runtime = new WhisperRuntimeManager();
  const recordings = new RecordingStore();
  const summarizer = new LmStudioSummarizer();
  const videoSubtitles = new VideoSubtitleGenerator(models, runtime);
  const videoRoughCut = new VideoRoughCutGenerator(models, runtime, summarizer);
  const musicLoop = new MusicLoopGenerator();
  const dictation = new DictationController(configStore, windows, models, runtime, recordings);
  const chatTts = new ChatTtsController(configStore, windows);
  const jobs = new JobManager();
  jobs.on("change", (job: JobSnapshot) => windows.sendJob(job));

  registerIpc({ configStore, windows, models, runtime, dictation, recordings, summarizer, videoSubtitles, videoRoughCut, musicLoop, chatTts, jobs });

  await windows.createOverlayWindow();
  await windows.createSettingsWindow(false);
  createTray(windows, dictation);
  registerHotkeys(configStore, dictation);
  chatTts.start();

  configStore.onDidChange(() => {
    registerHotkeys(configStore, dictation);
    chatTts.reconfigure();
  });

  app.on("activate", () => windows.createSettingsWindow(true));
  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
    holdMonitor?.stop();
    chatTts.stop();
  });
}

function configureDisplayMediaCapture(): void {
  session.defaultSession.setDisplayMediaRequestHandler((_request, callback) => {
    desktopCapturer.getSources({ types: ["screen"] }).then((sources) => {
      callback({
        video: sources[0],
        audio: "loopback"
      });
    });
  });
}

function registerHotkeys(configStore: ConfigStore, dictation: DictationController): void {
  globalShortcut.unregisterAll();
  holdMonitor?.stop();
  holdMonitor = undefined;

  const config = configStore.get();
  if (config.activationMode === "pushToTalk") {
    holdMonitor = new HotkeyHoldMonitor(config.hotkey);
    holdMonitor.on("down", () => dictation.startRecording());
    holdMonitor.on("up", () => dictation.stopRecording());
    holdMonitor.on("error", (error) => dictation.setError(error.message));
    holdMonitor.start();
  } else {
    const hotkey = registerDictationHotkey(config.hotkey, () => dictation.toggleRecording());
    if (!hotkey) {
      dictation.setError(`Could not register hotkey ${config.hotkey}. It may already be used by Windows or another app; choose a different shortcut in Settings.`);
    } else if (hotkey !== config.hotkey) {
      void configStore.patch({ key: "hotkey", value: hotkey }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Could not save fallback hotkey";
        dictation.setError(message);
      });
    }
  }
}

function registerDictationHotkey(accelerator: string, callback: () => void): string | undefined {
  const preferred = accelerator.trim();
  if (preferred && tryRegisterHotkey(preferred, callback)) return preferred;

  const shouldTryFallbacks = !preferred || preferred === LEGACY_DEFAULT_HOTKEY || preferred === defaultConfig.hotkey;
  if (!shouldTryFallbacks) return undefined;

  for (const fallback of FALLBACK_DICTATION_HOTKEYS) {
    if (fallback === preferred) continue;
    if (tryRegisterHotkey(fallback, callback)) return fallback;
  }

  return undefined;
}

function tryRegisterHotkey(accelerator: string, callback: () => void): boolean {
  try {
    return globalShortcut.register(accelerator, callback);
  } catch {
    return false;
  }
}

function createTray(windows: WindowManager, dictation: DictationController): void {
  const fileIcon = nativeImage.createFromPath(join(app.getAppPath(), "build", "icon.ico"));
  const fallbackIcon = nativeImage.createFromDataURL(VOICY_TRAY_ICON);
  const icon = (fileIcon.isEmpty() ? fallbackIcon : fileIcon).resize({ width: 16, height: 16 });
  icon.setTemplateImage(false);

  tray = new Tray(icon);
  tray.setToolTip("Voicy");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Settings", click: () => windows.createSettingsWindow(true) },
      { label: "Video subtitles", click: () => windows.createVideoSubtitlesWindow() },
      { label: "Rough cut", click: () => windows.createRoughCutWindow() },
      { label: "Music loop", click: () => windows.createMusicLoopWindow() },
      { label: "Chat read-aloud", click: () => windows.createChatTtsWindow() },
      { label: "Progress", click: () => windows.createProgressWindow() },
      { label: "Toggle dictation", click: () => dictation.toggleRecording() },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() }
    ])
  );
}

const VOICY_TRAY_ICON =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAACZklEQVR4nO2b0W7DIAxF75P7/1/XqUVsUiWQA7tJVSf26Mgg9hGa5zjgGCIB2rZtW6/Xb7/fv/3b3ve5os/zKZ1Oa+12+8Wu648AeZ4zGAz6fD6nBOp5nrXaaxRFvqLo5UD8SsBVi10URV6e5zJxz/MjAOq6lqYpAJqmgaZpXxG1HJj1ksD/1fV9fycA0LbtSIjbtqVSqYwG6LoOCIGmaRtUVQWApmkAgGEYgKqqEEIIGIYBIIRA13VgWRaM44Bt29Dr9d5BdXlmDmEYGq/Xiz/Rtu24LEuz2QxFUWA2mwFZluF6veJ6vUKh4Hu5LdWRs3Esjo6Pjo7KOI6oqgqbzQZ938N1XbBtG9d1we12w7Zt6PX6Dy2LUiJiNBrRNI1gMDi1pQqBwB0fHx0dMeNb3/eRxp6SJIRAmqaIogir1Qp838c0TXAcB8/zgGEYJ5Z2tG0Lp9MJz+dzgjlYrVYIIYS6raVpiiAIeJ6H4zgEQQCqqkLXdcRxDHzfx3Ec3N/fc3h4yP39feq/cphVDbhOAMl1XcyyDE3TaLVaMh6PuVyuzGazndICAMuySJKEpmm43W5sbm7y8PCQTqcjiiI0TZPL5YbDx/xpKQU2RsY9Pj7m8PAwz8/P1Go1EolEqlQq0TStlmVJpVJp1PE8DyJBEIS3Yop8WmCWZYm6rmW/3yeXy5FKpULXdRwOB+q6lr7vWdf1YKcVAMuy5HK5MhqNQFEUwnA8HwA4joMgCOTzeVKpFIvFAsuyYrVa8VCTZQEXCFwLcIGYV64g/0GNdXV1lclk0rbtdrtdiqJIKpUil8uRSqVYr9fI5XJYlhXL5RKJRIK+7yNNU+I4jnw+TzAYJJ/P88S53lnABYIXCF4geIHgBXy9bgIsRRHpdJpIJFIgBEGQfD5PHMew3+9p2xZBEHA4HDgcDvR6PQAulwu2bWM2m9FqtQAA27ZxOBw8PT3h8Xg0T6mbM8C2beRyuUahUADj8ZjxeIyqqrhcLqRSKXq9Hu/3O5PJJJPJBJfLBUEQ8DzPi/oU+TobwHhpsKPt+/4vhBBwOBwIgoDD4QAAz/MwGAxQFAUul4uFQoFIJEKhEOfzGZIkYRiGk8/nuVwuFAoFkiThdDpRKpWw2WzQdR0AkiQBAE3T8H1f6rqWLMtIkkQul2O5XCKRSLDZbFgsFmiaduJi/NgG2rZNEARotVq4XC4MBoPC5XLBYrEAQNM0FEVBr9eTzWZZFqvVCr/fj8PhQCaTQZIkbNum0+lAsiyKoqAoiqINlvVHgGEYcDqdcDgcuFwufD4fZrOZ1+2DqSUTeJ6HYRjI5XKkUilSqRTxeJxkMslms0GapsFqteLz+QAAtm3D8zyazSYsFguOxyOZTIbD4UA6naZpGk3T6HQ6EolE0jQNlmXx+Xx4PB48Hg+qqpZ8W8EGAx8m8i7m/wPLbFAwKXP8tgAAAABJRU5ErkJggg==";
