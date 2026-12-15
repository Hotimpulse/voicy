import { app, dialog, globalShortcut, Menu, nativeImage, Tray } from 'electron';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { defaultConfig } from '../../shared/defaultConfig';
import { ConfigStore } from '../config/configStore';
import { WindowManager } from '../windows/windowManager';
import { ModelManager } from '../models/modelManager';
import { RecordingStore } from '../recordings/recordingStore';
import { WhisperRuntimeManager } from '../runtime/whisperRuntimeManager';
import { LmStudioSummarizer } from '../summaries/lmStudioSummarizer';
import { DictationController } from '../dictation/dictationController';
import { HotkeyHoldMonitor } from '../hotkeys/hotkeyHoldMonitor';
import { registerIpc } from '../ipc/registerIpc';
import { MusicLoopGenerator } from '../audio/musicLoopGenerator';
import { VideoSubtitleGenerator } from '../video/videoSubtitleGenerator';
import { VideoRoughCutGenerator } from '../video/videoRoughCutGenerator';
import { ChatTtsController } from '../chatTts/chatTtsController';
import { VoiceVariantStore } from '../chatTts/voiceVariantStore';
import { VoiceReferenceTranscriber } from '../chatTts/voiceReferenceTranscriber';
import { JobManager } from '../jobs/jobManager';
import { ThumbnailSessionStore } from '../thumbnails/thumbnailSessionStore';
import { UpdateService } from '../update/updateService';
import { ChatTtsCredentialStore } from '../chatTts/chatTtsCredentialStore';
import { DisplayMediaCapturePolicy } from '../media/displayMediaCapture';
import { MediaDownloader } from '../downloader/mediaDownloader';
import { registerDownloaderIpc } from '../downloader/registerDownloaderIpc';
import { SoundEffectsService } from '../soundEffects/soundEffectsService';
import { registerSoundEffectsIpc } from '../soundEffects/registerSoundEffectsIpc';
import { getVoicyIconPath } from '../windows/appIcon';
import { FaceSwapService } from '../faceSwap/faceSwapService';
import { registerFaceSwapIpc } from '../faceSwap/registerFaceSwapIpc';
import { ModelRepositoryService } from '../models/modelRepositoryService';
import { CharacterReplacementService } from '../characterReplacement/characterReplacementService';
import { registerCharacterReplacementIpc } from '../characterReplacement/registerCharacterReplacementIpc';
import { registerModelRepositoryIpc } from '../models/registerModelRepositoryIpc';
import type { JobSnapshot } from '../../shared/types';

let tray: Tray | undefined;
let holdMonitor: HotkeyHoldMonitor | undefined;

const LEGACY_DEFAULT_HOTKEY = 'CommandOrControl+Alt+D';
const FALLBACK_DICTATION_HOTKEYS = [defaultConfig.hotkey, 'CommandOrControl+Alt+Space', 'CommandOrControl+Shift+D'];

export async function bootstrap(): Promise<void> {
  app.setAppUserModelId('app.voicy.desktop');
  const displayCapture = new DisplayMediaCapturePolicy();
  displayCapture.configure();

  const configStore = new ConfigStore();
  await configStore.load();
  const chatTtsCredentials = new ChatTtsCredentialStore();
  await chatTtsCredentials.initialize(configStore.takeLegacyChatTtsRelayToken());
  await configStore.removeLegacySecrets();
  const windows = new WindowManager(configStore);
  app.on('before-quit', () => windows.beginQuit());
  const models = new ModelManager();
  const runtime = new WhisperRuntimeManager();
  const recordings = new RecordingStore();
  const summarizer = new LmStudioSummarizer();
  const videoSubtitles = new VideoSubtitleGenerator(models, runtime);
  const videoRoughCut = new VideoRoughCutGenerator(models, runtime, summarizer);
  const musicLoop = new MusicLoopGenerator();
  const dictation = new DictationController(configStore, windows, models, runtime, recordings);
  const chatTts = new ChatTtsController(configStore, windows, chatTtsCredentials);
  const voiceVariants = new VoiceVariantStore();
  const voiceReferenceTranscriber = new VoiceReferenceTranscriber(models, runtime);
  const jobs = new JobManager();
  const downloader = new MediaDownloader(
    join(app.getPath('userData'), 'downloader'),
    join(app.getPath('downloads'), 'Voicy')
  );
  await downloader.initialize();
  registerDownloaderIpc(downloader, configStore, jobs);
  const soundEffects = new SoundEffectsService();
  const faceSwap = new FaceSwapService();
  const characterReplacement = new CharacterReplacementService();
  registerCharacterReplacementIpc(characterReplacement, configStore, jobs);
  registerSoundEffectsIpc(soundEffects, configStore, jobs);
  registerFaceSwapIpc(faceSwap, configStore, jobs);
  const thumbnails = new ThumbnailSessionStore();
  await thumbnails.initialize();
  registerModelRepositoryIpc(
    new ModelRepositoryService({
      config: () => configStore.get(),
      soundRoot: async () => (await soundEffects.getSettings()).root,
      faceRoot: async () => (await faceSwap.getSettings()).root,
      characterRoot: async () => (await characterReplacement.getSettings()).modelDirectory,
      token: () => thumbnails.getHuggingFaceToken(),
    }),
    jobs
  );
  const updates = new UpdateService(
    (status) => windows.sendUpdateStatus(status),
    () => windows.prepareForUpdate()
  );
  jobs.on('change', (job: JobSnapshot) => windows.sendJob(job));

  registerIpc({
    configStore,
    windows,
    models,
    runtime,
    dictation,
    recordings,
    summarizer,
    videoSubtitles,
    videoRoughCut,
    musicLoop,
    chatTts,
    voiceVariants,
    voiceReferenceTranscriber,
    jobs,
    thumbnails,
    updates,
    displayCapture,
  });

  await windows.createOverlayWindow();
  await windows.createSettingsWindow(false);
  createTray(windows, dictation);
  registerHotkeys(configStore, dictation);
  void updates.check();
  const updateCheckTimer = setInterval(() => void updates.check(), 15 * 60 * 1000);
  chatTts.start();

  configStore.onDidChange((nextConfig) => {
    registerHotkeys(configStore, dictation);
    chatTts.reconfigure();
  });

  app.on('activate', () => windows.createSettingsWindow(true));
  app.on('will-quit', () => {
    for (const job of jobs.list())
      if (
        job.feature === 'downloader' ||
        job.feature === 'sound-effects' ||
        job.feature === 'face-swap' ||
        job.feature === 'character-replacement' ||
        job.feature === 'model-repositories'
      )
        jobs.cancel(job.id);
    void downloader.dispose();
    clearInterval(updateCheckTimer);
    globalShortcut.unregisterAll();
    holdMonitor?.stop();
    dictation.dispose();
    chatTts.stop();
  });
}

function registerHotkeys(configStore: ConfigStore, dictation: DictationController): void {
  globalShortcut.unregisterAll();
  holdMonitor?.stop();
  holdMonitor = undefined;

  const config = configStore.get();
  if (config.activationMode === 'pushToTalk') {
    holdMonitor = new HotkeyHoldMonitor(config.hotkey);
    holdMonitor.on('down', () => dictation.startRecording());
    holdMonitor.on('up', () => dictation.stopRecording());
    holdMonitor.on('error', (error) => dictation.setError(error.message));
    holdMonitor.start();
  } else {
    const hotkey = registerDictationHotkey(config.hotkey, () => dictation.toggleRecording());
    if (!hotkey) {
      dictation.setError(
        `Could not register hotkey ${config.hotkey}. It may already be used by Windows or another app; choose a different shortcut in Settings.`
      );
    } else if (hotkey !== config.hotkey) {
      void configStore.patch({ key: 'hotkey', value: hotkey }).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : 'Could not save fallback hotkey';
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
  const fileIcon = nativeImage.createFromPath(getVoicyIconPath());
  const fallbackIcon = nativeImage.createFromDataURL(VOICY_TRAY_ICON);
  const icon = (fileIcon.isEmpty() ? fallbackIcon : fileIcon).resize({ width: 16, height: 16 });
  icon.setTemplateImage(false);

  tray = new Tray(icon);
  tray.setToolTip('Voicy');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Settings', click: () => windows.createSettingsWindow(true) },
      {
        label: 'Toggle Voicy card',
        click: () => {
          void windows.toggleOverlayWindow();
        },
      },
      {
        label: 'Video',
        submenu: [
          { label: 'Face swap', click: () => windows.createSettingsWindow(true, 'video/face-swap') },
          {
            label: 'Character replacement',
            click: () => windows.createSettingsWindow(true, 'video/character-replacement'),
          },
          { label: 'Rough cut', click: () => windows.createRoughCutWindow() },
          { label: 'Subtitles', click: () => windows.createVideoSubtitlesWindow() },
        ],
      },
      {
        label: 'Audio',
        submenu: [
          { label: 'Music loop', click: () => windows.createMusicLoopWindow() },
          { label: 'Sound effects', click: () => windows.createSettingsWindow(true, 'audio/sound-effects') },
          { label: 'Chat TTS', click: () => windows.createChatTtsWindow() },
        ],
      },
      { label: 'Thumbnail', click: () => windows.createThumbnailWindow() },
      { label: 'Downloader', click: () => windows.createDownloaderWindow() },
      { label: 'Docs', click: () => windows.createDocsWindow() },
      { label: 'Toggle dictation', click: () => dictation.toggleRecording() },
      { type: 'separator' },
      { label: 'Uninstall Voicy…', click: () => void uninstallVoicy() },
      { label: 'Quit', click: () => app.quit() },
    ])
  );
}

async function uninstallVoicy(): Promise<void> {
  if (!app.isPackaged) {
    await dialog.showMessageBox({
      type: 'info',
      title: 'Uninstall Voicy',
      message: 'Uninstall is available in the installed Windows app, not while Voicy is running from source.',
    });
    return;
  }

  const uninstallerPath = join(dirname(app.getPath('exe')), 'Uninstall Voicy.exe');
  if (!existsSync(uninstallerPath)) {
    await dialog.showMessageBox({
      type: 'error',
      title: 'Uninstaller not found',
      message:
        "Voicy's Windows uninstaller could not be found. Use Windows Settings → Apps → Installed apps to remove Voicy.",
    });
    return;
  }

  const confirmation = await dialog.showMessageBox({
    type: 'warning',
    buttons: ['Cancel', 'Uninstall Voicy'],
    defaultId: 0,
    cancelId: 0,
    title: 'Uninstall Voicy?',
    message: 'Voicy will close and the Windows uninstaller will open.',
    detail:
      'Your app files will be removed. Local recordings and other user-created files may remain on your computer.',
  });
  if (confirmation.response !== 1) return;

  try {
    const uninstaller = spawn(uninstallerPath, [], { detached: true, stdio: 'ignore', windowsHide: false });
    uninstaller.unref();
    app.quit();
  } catch (error) {
    await dialog.showMessageBox({
      type: 'error',
      title: 'Could not start uninstaller',
      message: error instanceof Error ? error.message : "Voicy's Windows uninstaller could not be started.",
    });
  }
}

const VOICY_TRAY_ICON =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAACZklEQVR4nO2b0W7DIAxF75P7/1/XqUVsUiWQA7tJVSf26Mgg9hGa5zjgGCIB2rZtW6/Xb7/fv/3b3ve5os/zKZ1Oa+12+8Wu648AeZ4zGAz6fD6nBOp5nrXaaxRFvqLo5UD8SsBVi10URV6e5zJxz/MjAOq6lqYpAJqmgaZpXxG1HJj1ksD/1fV9fycA0LbtSIjbtqVSqYwG6LoOCIGmaRtUVQWApmkAgGEYgKqqEEIIGIYBIIRA13VgWRaM44Bt29Dr9d5BdXlmDmEYGq/Xiz/Rtu24LEuz2QxFUWA2mwFZluF6veJ6vUKh4Hu5LdWRs3Esjo6Pjo7KOI6oqgqbzQZ938N1XbBtG9d1we12w7Zt6PX6Dy2LUiJiNBrRNI1gMDi1pQqBwB0fHx0dMeNb3/eRxp6SJIRAmqaIogir1Qp838c0TXAcB8/zgGEYJ5Z2tG0Lp9MJz+dzgjlYrVYIIYS6raVpiiAIeJ6H4zgEQQCqqkLXdcRxDHzfx3Ec3N/fc3h4yP39feq/cphVDbhOAMl1XcyyDE3TaLVaMh6PuVyuzGazndICAMuySJKEpmm43W5sbm7y8PCQTqcjiiI0TZPL5YbDx/xpKQU2RsY9Pj7m8PAwz8/P1Go1EolEqlQq0TStlmVJpVJp1PE8DyJBEIS3Yop8WmCWZYm6rmW/3yeXy5FKpULXdRwOB+q6lr7vWdf1YKcVAMuy5HK5MhqNQFEUwnA8HwA4joMgCOTzeVKpFIvFAsuyYrVa8VCTZQEXCFwLcIGYV64g/0GNdXV1lclk0rbtdrtdiqJIKpUil8uRSqVYr9fI5XJYlhXL5RKJRIK+7yNNU+I4jnw+TzAYJJ/P88S53lnABYIXCF4geIHgBXy9bgIsRRHpdJpIJFIgBEGQfD5PHMew3+9p2xZBEHA4HDgcDvR6PQAulwu2bWM2m9FqtQAA27ZxOBw8PT3h8Xg0T6mbM8C2beRyuUahUADj8ZjxeIyqqrhcLqRSKXq9Hu/3O5PJJJPJBJfLBUEQ8DzPi/oU+TobwHhpsKPt+/4vhBBwOBwIgoDD4QAAz/MwGAxQFAUul4uFQoFIJEKhEOfzGZIkYRiGk8/nuVwuFAoFkiThdDpRKpWw2WzQdR0AkiQBAE3T8H1f6rqWLMtIkkQul2O5XCKRSLDZbFgsFmiaduJi/NgG2rZNEARotVq4XC4MBoPC5XLBYrEAQNM0FEVBr9eTzWZZFqvVCr/fj8PhQCaTQZIkbNum0+lAsiyKoqAoiqINlvVHgGEYcDqdcDgcuFwufD4fZrOZ1+2DqSUTeJ6HYRjI5XKkUilSqRTxeJxkMslms0GapsFqteLz+QAAtm3D8zyazSYsFguOxyOZTIbD4UA6naZpGk3T6HQ6EolE0jQNlmXx+Xx4PB48Hg+qqpZ8W8EGAx8m8i7m/wPLbFAwKXP8tgAAAABJRU5ErkJggg==';
