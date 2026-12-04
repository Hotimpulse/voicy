import { app, clipboard, dialog, ipcMain, Menu, shell } from 'electron';
import type { ConfigStore } from '../config/configStore';
import type { DictationController } from '../dictation/dictationController';
import type { ModelManager } from '../models/modelManager';
import type { MusicLoopGenerator } from '../audio/musicLoopGenerator';
import type { RecordingStore } from '../recordings/recordingStore';
import type { WhisperRuntimeManager } from '../runtime/whisperRuntimeManager';
import type { LmStudioSummarizer } from '../summaries/lmStudioSummarizer';
import type { ChatTtsController } from '../chatTts/chatTtsController';
import type { VoiceVariantStore } from '../chatTts/voiceVariantStore';
import type { VoiceReferenceTranscriber } from '../chatTts/voiceReferenceTranscriber';
import type { VideoRoughCutGenerator } from '../video/videoRoughCutGenerator';
import type { VideoSubtitleGenerator } from '../video/videoSubtitleGenerator';
import type { WindowManager } from '../windows/windowManager';
import type { JobManager } from '../jobs/jobManager';
import type { ThumbnailSessionStore } from '../thumbnails/thumbnailSessionStore';
import type { UpdateService } from '../update/updateService';
import type { DisplayMediaCapturePolicy } from '../media/displayMediaCapture';
import { generateLocalImage, generateLocalFaces, assertLocalImageModel } from '../thumbnails/localImageGenerator';
import { generateFaceVariations, generateLocalTitleSuggestions } from '../thumbnails/openAiThumbnailGenerator';
import { installThumbnailRmbgDependencies, removeThumbnailBackground } from '../thumbnails/rmbgRemover';
import type {
  AppConfigPatch,
  MusicLoopOptions,
  RoughCutAiSettings,
  RoughCutOptions,
  RoughCutScriptItem,
  SaveVoiceVariantInput,
  StreamingAudioPayload,
  TranscribeAudioPayload,
  VideoSubtitleOptions,
} from '../../shared/types';
import { pathToFileURL } from 'node:url';
import { WHISPER_MODELS } from '../../shared/whisperModels';

interface IpcServices {
  configStore: ConfigStore;
  windows: WindowManager;
  models: ModelManager;
  runtime: WhisperRuntimeManager;
  dictation: DictationController;
  recordings: RecordingStore;
  summarizer: LmStudioSummarizer;
  videoSubtitles: VideoSubtitleGenerator;
  videoRoughCut: VideoRoughCutGenerator;
  musicLoop: MusicLoopGenerator;
  chatTts: ChatTtsController;
  voiceVariants: VoiceVariantStore;
  voiceReferenceTranscriber: VoiceReferenceTranscriber;
  jobs: JobManager;
  thumbnails: ThumbnailSessionStore;
  updates: UpdateService;
  displayCapture: DisplayMediaCapturePolicy;
}

export function registerIpc({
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
}: IpcServices): void {
  ipcMain.handle('config:get', () => configStore.get());
  ipcMain.handle('config:patch', (_, patch: AppConfigPatch) => configStore.patch(assertConfigPatch(patch)));
  ipcMain.handle('models:list', () => WHISPER_MODELS);
  ipcMain.handle('models:status', (_, modelId: string) => models.getStatus(assertModelId(modelId)));
  ipcMain.handle('models:folder', () => models.getModelsDir());
  ipcMain.handle('models:reveal-folder', () => shell.openPath(models.getModelsDir()));
  ipcMain.handle('files:open-folder', (_, path: string) => shell.openPath(assertString(path, 'folder path')));
  ipcMain.handle('files:show-in-folder', (_, path: string) => {
    const filePath = assertString(path, 'file path');
    shell.showItemInFolder(filePath);
    return filePath;
  });
  ipcMain.handle('files:media-url', (_, path: string) => pathToFileURL(assertString(path, 'media path')).toString());
  ipcMain.handle('models:download', (_, modelId: string) =>
    jobs.run('models', 'download', ({ signal }) =>
      models.download(assertModelId(modelId), (progress) => windows.sendDownloadProgress(progress), signal)
    )
  );
  ipcMain.handle('runtime:status', () => runtime.getStatus());
  ipcMain.handle('runtime:install', () =>
    jobs.run('runtime', 'install', ({ signal }) =>
      runtime.install((progress) => windows.sendDownloadProgress(progress), signal)
    )
  );
  ipcMain.handle('runtime:reveal-folder', async () => {
    const status = await runtime.getStatus();
    return shell.openPath(status.folder);
  });
  ipcMain.handle('dialog:pick-executable', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose whisper-cli.exe',
      properties: ['openFile'],
      filters: [{ name: 'Windows executable', extensions: ['exe'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-ffmpeg', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose ffmpeg.exe',
      properties: ['openFile'],
      filters: [{ name: 'Windows executable', extensions: ['exe'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-subtitle-video', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose a video file',
      properties: ['openFile'],
      filters: [{ name: 'Video files', extensions: ['mp4', 'mov'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-rough-cut-media', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose a video or audio file for transcript editing',
      properties: ['openFile'],
      filters: [
        {
          name: 'Video and audio files',
          extensions: [
            'mp4',
            'mov',
            'mkv',
            'm4v',
            'webm',
            'avi',
            'mpg',
            'mpeg',
            'wmv',
            'mp3',
            'wav',
            'm4a',
            'aac',
            'flac',
            'aif',
            'aiff',
            'ogg',
            'opus',
            'wma',
          ],
        },
        { name: 'Video files', extensions: ['mp4', 'mov', 'mkv', 'm4v', 'webm', 'avi', 'mpg', 'mpeg', 'wmv'] },
        { name: 'Audio files', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'aif', 'aiff', 'ogg', 'opus', 'wma'] },
      ],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  // Kept while older renderer bundles may still be running during development.
  ipcMain.handle('dialog:pick-rough-cut-video', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose media',
      properties: ['openFile'],
      filters: [{ name: 'Media files', extensions: ['mp4', 'mov', 'mp3', 'wav'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-audio', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose a song',
      properties: ['openFile'],
      filters: [
        { name: 'Audio files', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'aif', 'aiff', 'ogg', 'opus', 'wma'] },
      ],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-voice-reference', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose an F5-TTS voice reference',
      properties: ['openFile'],
      filters: [{ name: 'Audio files', extensions: ['wav', 'flac', 'mp3', 'm4a', 'ogg'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-python', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose the F5-TTS Python executable',
      properties: ['openFile'],
      filters: [{ name: 'Python executable', extensions: ['exe'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-qwen-cache', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose a folder for Qwen3-TTS model files (about 4.5 GB)',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-output-folder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose subtitle output folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-rough-cut-output-folder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose rough cut output folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dialog:pick-music-output-folder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose music output folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('dictation:start', () => dictation.startRecording());
  ipcMain.handle('dictation:state', () => dictation.getSnapshot());
  ipcMain.handle('jobs:list', () => jobs.list());
  ipcMain.handle('jobs:cancel', (_, id: string) => jobs.cancel(assertString(id, 'job id')));
  ipcMain.handle('media:authorize-desktop-capture', (event) => displayCapture.authorize(event.sender));
  ipcMain.handle('media:release-desktop-capture', (event) => displayCapture.release(event.sender));
  ipcMain.handle('dictation:stop', () => dictation.stopRecording());
  ipcMain.handle('dictation:toggle', () => dictation.toggleRecording());
  ipcMain.handle('dictation:no-audio', (_, sessionId?: string) => dictation.finishWithoutAudio(sessionId));
  ipcMain.handle('dictation:error', (_, message: string, sessionId?: string) =>
    dictation.setError(assertString(message, 'error message'), sessionId)
  );
  ipcMain.handle('dictation:audio', (_, payload: StreamingAudioPayload) =>
    dictation.pushRecordingAudio(assertStreamingAudioPayload(payload))
  );
  ipcMain.handle('dictation:transcribe', (_, payload: TranscribeAudioPayload) =>
    dictation.transcribeAndPaste({ sessionId: assertString(payload?.sessionId, 'dictation session id') })
  );
  ipcMain.handle('recordings:list', () => recordings.list());
  ipcMain.handle('recordings:list-all', () => recordings.list(true));
  ipcMain.handle('recordings:copy', async (_, id: string) => {
    const text = await recordings.read(id);
    clipboard.writeText(text);
    return text;
  });
  ipcMain.handle('recordings:read', (_, id: string) => recordings.read(id));
  ipcMain.handle('recordings:write', (_, id: string, text: string) => recordings.write(id, text));
  ipcMain.handle('recordings:rename', (_, id: string, nextName: string) => recordings.rename(id, nextName));
  ipcMain.handle('recordings:delete', (_, id: string) => recordings.delete(id));
  ipcMain.handle('recordings:reveal-folder', () => shell.openPath(recordings.getFolder()));
  ipcMain.handle('summaries:list-models', () => summarizer.listModels(configStore.get()));
  ipcMain.handle('summaries:generate', async (_, recordingId: string) => {
    const transcript = await recordings.read(recordingId);
    return jobs.run('summaries', 'generate', async ({ signal }) => {
      const summary = await summarizer.summarize(transcript, configStore.get(), signal);
      const file = await recordings.saveSummary(recordingId, summary);
      return { file, text: summary };
    });
  });
  ipcMain.handle('video-subtitles:generate', async (_, videoPath: string, options: VideoSubtitleOptions) => {
    assertString(videoPath, 'video path');
    assertObject(options, 'subtitle options');
    try {
      return await jobs.run('video-subtitles', 'generate', ({ signal }) =>
        videoSubtitles.generate(
          videoPath,
          options,
          configStore.get(),
          (progress) => windows.sendVideoSubtitleProgress(progress),
          signal
        )
      );
    } catch (error) {
      windows.sendVideoSubtitleProgress({
        stage: 'error',
        message: error instanceof Error ? error.message : 'Subtitle generation failed',
      });
      throw error;
    }
  });
  ipcMain.handle('video-subtitles:reveal', (_, path: string) => {
    shell.showItemInFolder(path);
    return path;
  });
  ipcMain.handle('rough-cut:generate', async (_, videoPath: string, options: RoughCutOptions) => {
    assertString(videoPath, 'video path');
    assertObject(options, 'rough-cut options');
    try {
      return await videoRoughCut.generate(videoPath, options, configStore.get(), (progress) =>
        windows.sendRoughCutProgress(progress)
      );
    } catch (error) {
      windows.sendRoughCutProgress({
        stage: 'error',
        message: error instanceof Error ? error.message : 'Rough cut generation failed',
      });
      throw error;
    }
  });
  ipcMain.handle('rough-cut:analyze', async (_, videoPath: string, options: RoughCutOptions) => {
    assertString(videoPath, 'video path');
    assertObject(options, 'rough-cut options');
    try {
      return await videoRoughCut.analyze(videoPath, options, configStore.get(), (progress) =>
        windows.sendRoughCutProgress(progress)
      );
    } catch (error) {
      windows.sendRoughCutProgress({
        stage: 'error',
        message: error instanceof Error ? error.message : 'Rough cut analysis failed',
      });
      throw error;
    }
  });
  ipcMain.handle(
    'rough-cut:render-approved',
    async (_, videoPath: string, options: RoughCutOptions, items: RoughCutScriptItem[]) => {
      assertString(videoPath, 'video path');
      assertObject(options, 'rough-cut options');
      if (!Array.isArray(items)) throw new Error('Invalid rough-cut script');
      try {
        return await videoRoughCut.renderApproved(videoPath, options, items, configStore.get(), (progress) =>
          windows.sendRoughCutProgress(progress)
        );
      } catch (error) {
        windows.sendRoughCutProgress({
          stage: 'error',
          message: error instanceof Error ? error.message : 'Approved rough cut failed',
        });
        throw error;
      }
    }
  );
  ipcMain.handle(
    'rough-cut:auto-select',
    async (_, items: RoughCutScriptItem[], options: RoughCutOptions, settings: RoughCutAiSettings) => {
      if (!Array.isArray(items)) throw new Error('Invalid rough-cut transcript');
      assertObject(options, 'rough-cut options');
      assertRoughCutAiSettings(settings);
      try {
        return await videoRoughCut.autoSelect(items, options, settings, configStore.get(), (progress) =>
          windows.sendRoughCutProgress(progress)
        );
      } catch (error) {
        windows.sendRoughCutProgress({
          stage: 'error',
          message: error instanceof Error ? error.message : 'AI auto-select failed',
        });
        throw error;
      }
    }
  );
  ipcMain.handle('rough-cut:export-preview', async (_, previewPath: string, outputDirectory: string) =>
    videoRoughCut.exportPreview(
      assertString(previewPath, 'preview path'),
      typeof outputDirectory === 'string' ? outputDirectory : ''
    )
  );
  ipcMain.handle('rough-cut:reveal', (_, path: string) => {
    shell.showItemInFolder(path);
    return path;
  });
  ipcMain.handle('music-loop:generate', async (_, audioPath: string, options: MusicLoopOptions) => {
    assertString(audioPath, 'audio path');
    assertObject(options, 'music-loop options');
    try {
      return await musicLoop.generate(audioPath, options, configStore.get(), (progress) =>
        windows.sendMusicLoopProgress(progress)
      );
    } catch (error) {
      windows.sendMusicLoopProgress({
        stage: 'error',
        message: error instanceof Error ? error.message : 'Music extension failed',
      });
      throw error;
    }
  });
  ipcMain.handle('music-loop:reveal', (_, path: string) => {
    shell.showItemInFolder(path);
    return path;
  });
  ipcMain.handle('chat-tts:status', () => chatTts.getStatus());
  ipcMain.handle('chat-tts:credentials-status', () => chatTts.getCredentialsStatus());
  ipcMain.handle('chat-tts:save-relay-token', (_, token: unknown) =>
    chatTts.saveRelayToken(assertStringOrEmpty(token, 'chat relay token'))
  );
  ipcMain.handle('chat-tts:test-voice', (_, text?: string) => chatTts.testVoice(text));
  ipcMain.handle('chat-tts:export-voice', async (_, text?: string) => {
    const voiceText = assertString(text, 'voice test text');
    const result = await dialog.showSaveDialog({
      title: 'Export Chat TTS voice test',
      defaultPath: 'voicy-voice-test.wav',
      filters: [{ name: 'WAV audio', extensions: ['wav'] }],
    });
    if (result.canceled || !result.filePath) return '';
    const outputPath = /\.wav$/i.test(result.filePath) ? result.filePath : `${result.filePath}.wav`;
    return chatTts.exportVoice(voiceText, outputPath);
  });
  ipcMain.handle('chat-tts:reconnect', () => chatTts.reconfigure(true));
  ipcMain.handle('chat-tts:transcribe-reference', (_, audioPath: unknown) =>
    voiceReferenceTranscriber.transcribe(assertString(audioPath, 'voice recording path'), configStore.get())
  );
  ipcMain.handle('chat-tts:list-voices', () => voiceVariants.list());
  ipcMain.handle('chat-tts:save-voice', async (_, input: SaveVoiceVariantInput) => {
    if (!input || typeof input !== 'object') throw new Error('Invalid voice variant');
    const previous = input.id ? (await voiceVariants.list()).find((item) => item.id === input.id) : undefined;
    const voice = await voiceVariants.save({
      id: input.id === undefined ? undefined : assertString(input.id, 'voice id'),
      name: assertString(input.name, 'voice name'),
      audioPath: assertString(input.audioPath, 'voice recording path'),
      referenceText: assertString(input.referenceText, 'reference transcript'),
      speed: input.speed,
    });
    const config = await configStore.patch({
      key: 'chatTts',
      value: { referenceAudioPath: voice.audioPath, referenceText: voice.referenceText, speed: voice.speed },
    });
    if (previous && previous.audioPath !== voice.audioPath)
      await voiceVariants.pruneUnusedAudio(previous.audioPath).catch(() => undefined);
    return { voice, config };
  });
  ipcMain.handle('chat-tts:load-voice', async (_, id: unknown) => {
    const voice = await voiceVariants.get(assertString(id, 'voice id'));
    return configStore.patch({
      key: 'chatTts',
      value: { referenceAudioPath: voice.audioPath, referenceText: voice.referenceText, speed: voice.speed },
    });
  });
  ipcMain.handle('chat-tts:delete-voice', async (_, id: unknown) => {
    const voice = (await voiceVariants.list()).find((item) => item.id === assertString(id, 'voice id'));
    if (!voice) throw new Error('Saved voice was not found');
    if (configStore.get().chatTts.referenceAudioPath === voice.audioPath)
      await configStore.patch({ key: 'chatTts', value: { referenceAudioPath: '', referenceText: '' } });
    await voiceVariants.remove(voice.id);
  });
  ipcMain.handle('thumbnail:list', () => thumbnails.list());
  ipcMain.handle('thumbnail:create', () => thumbnails.create());
  ipcMain.handle('thumbnail:save', (_, project) => thumbnails.save(assertThumbnailProject(project)));
  ipcMain.handle('thumbnail:delete', (_, id: string) => thumbnails.remove(assertString(id, 'thumbnail id')));
  ipcMain.handle('thumbnail:credentials-status', () => thumbnails.credentialsStatus());
  ipcMain.handle('thumbnail:save-openai-key', (_, apiKey: string) =>
    thumbnails.saveOpenAiKey(assertString(apiKey, 'OpenAI API key'))
  );
  ipcMain.handle('thumbnail:save-huggingface-token', (_, token: string) =>
    thumbnails.saveHuggingFaceToken(assertString(token, 'Hugging Face token'))
  );
  ipcMain.handle('thumbnail:generate-titles', (_, script: string, provider: unknown) => {
    const source = assertString(script, 'script');
    const titleProvider = assertThumbnailTitleProvider(provider);
    return titleProvider === 'lm-studio'
      ? jobs.run('thumbnail', 'lm-studio-titles', ({ signal }) =>
          summarizer.generateThumbnailTitles(source, configStore.get(), signal)
        )
      : generateLocalTitleSuggestions(source);
  });
  ipcMain.handle('thumbnail:generate-image', (_, prompt: unknown, model: unknown) =>
    jobs.run('thumbnail', 'local-image', ({ signal }) =>
      generateLocalImage(assertString(prompt, 'prompt'), assertLocalImageModel(model), undefined, signal)
    )
  );
  ipcMain.handle('thumbnail:generate-faces', async (_, referenceDataUrl: string, model: unknown = 'gpt-image-2') => {
    if (model !== 'gpt-image-2') {
      const selected = assertLocalImageModel(model);
      return jobs.run('thumbnail', 'face-variations', ({ signal, update }) =>
        generateLocalFaces(assertDataUrl(referenceDataUrl), selected, signal, (completed, total) =>
          update(`Generated ${completed} of ${total} face variations`, Math.round((completed / total) * 100))
        )
      );
    }
    const apiKey = thumbnails.getOpenAiKey();
    if (!apiKey) throw new Error('Add an OpenAI API key in Face studio before generating face variations.');
    return jobs.run('thumbnail', 'face-variations', ({ signal, update }) =>
      generateFaceVariations(apiKey, assertDataUrl(referenceDataUrl), signal, (completed, total) =>
        update(`Generated ${completed} of ${total} face variations`, Math.round((completed / total) * 100))
      )
    );
  });
  ipcMain.handle('thumbnail:remove-background', (_, imageDataUrl: string) =>
    jobs.run('thumbnail', 'rmbg-2.0', ({ signal }) =>
      removeThumbnailBackground(
        assertDataUrl(imageDataUrl),
        configStore.get(),
        thumbnails.getHuggingFaceToken(),
        signal
      )
    )
  );
  ipcMain.handle('thumbnail:install-rmbg', () =>
    jobs.run('thumbnail', 'install-rmbg-2.0', ({ update, signal }) =>
      installThumbnailRmbgDependencies(configStore.get(), (message) => update(message), signal)
    )
  );
  ipcMain.handle('update:status', () => updates.getStatus());
  ipcMain.handle('update:check', () => updates.check());
  ipcMain.handle('update:start', () => updates.start());
  ipcMain.handle('overlay:move-by', (_, deltaX: number, deltaY: number) => windows.moveOverlayBy(deltaX, deltaY));
  ipcMain.handle(
    'app:show-context-menu',
    () =>
      new Promise<void>((resolve, reject) => {
        let updateAudio = Promise.resolve();
        Menu.buildFromTemplate([
          {
            label: 'Mute microphone',
            type: 'checkbox',
            checked: configStore.get().audio.muted,
            click: (item) => {
              const muted = item.checked;
              updateAudio = configStore.patch({ key: 'audio', value: { muted } }).then(() => {
                if (muted) dictation.stopRecording();
              });
              // Keep the pending operation handled until the menu-close callback awaits it.
              void updateAudio.catch(() => undefined);
            },
          },
          { type: 'separator' },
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
          { label: 'Quit', click: () => app.quit() },
        ]).popup({
          callback: () => {
            void updateAudio.then(resolve, reject);
          },
        });
      })
  );
}

function assertConfigPatch(value: unknown): AppConfigPatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid configuration patch');
  const patch = value as { key?: unknown; value?: unknown };
  const keys = new Set([
    'activationMode',
    'hotkey',
    'summaries',
    'output',
    'local',
    'videoSubtitles',
    'roughCut',
    'musicLoop',
    'downloader',
    'chatTts',
    'audio',
    'overlay',
  ]);
  if (typeof patch.key !== 'string' || !keys.has(patch.key)) throw new Error('Invalid configuration section');
  if (
    patch.key === 'activationMode' || patch.key === 'hotkey'
      ? typeof patch.value !== 'string'
      : !patch.value || typeof patch.value !== 'object' || Array.isArray(patch.value)
  ) {
    throw new Error('Invalid configuration patch value');
  }
  if (patch.key === 'chatTts' && Object.prototype.hasOwnProperty.call(patch.value, 'relayToken')) {
    throw new Error('Chat relay tokens must be saved through the secure credential store');
  }
  return value as AppConfigPatch;
}

function assertString(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Invalid ${name}`);
  return value;
}

function assertStringOrEmpty(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new Error(`Invalid ${name}`);
  return value;
}

function assertStreamingAudioPayload(value: unknown): StreamingAudioPayload {
  assertObject(value, 'recording audio chunk');
  const payload = value as Partial<StreamingAudioPayload>;
  if (!(payload.audio instanceof ArrayBuffer) || payload.audio.byteLength % 4 !== 0)
    throw new Error('Invalid recording audio data');
  if (
    typeof payload.sampleRate !== 'number' ||
    !Number.isInteger(payload.sampleRate) ||
    payload.sampleRate < 8_000 ||
    payload.sampleRate > 192_000
  )
    throw new Error('Invalid recording sample rate');
  if (payload.audio.byteLength > 2 * 1024 * 1024) throw new Error('Recording audio chunk is too large');
  return {
    audio: payload.audio,
    sampleRate: payload.sampleRate,
    sessionId: assertString(payload.sessionId, 'dictation session id'),
  };
}

function assertObject(value: unknown, name: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid ${name}`);
}

function assertRoughCutAiSettings(value: unknown): asserts value is RoughCutAiSettings {
  assertObject(value, 'AI selection settings');
  const settings = value as Partial<RoughCutAiSettings>;
  if (
    (settings.provider !== 'lm-studio' && settings.provider !== 'openai') ||
    typeof settings.model !== 'string' ||
    typeof settings.baseUrl !== 'string'
  ) {
    throw new Error('Invalid AI selection settings');
  }
  if (!['none', 'low', 'medium', 'high', 'xhigh', 'max'].includes(String(settings.reasoningEffort)))
    throw new Error('Invalid reasoning effort');
  if (!['tight-cut', 'story-editor', 'gentle-cleanup'].includes(String(settings.agent)))
    throw new Error('Invalid editor agent');
  if (settings.provider === 'openai' && typeof settings.apiKey !== 'string') throw new Error('Invalid OpenAI API key');
}

function assertModelId(value: unknown): string {
  const id = assertString(value, 'model id');
  if (!WHISPER_MODELS.some((model) => model.id === id)) throw new Error('Unknown model id');
  return id;
}

function assertDataUrl(value: unknown): string {
  const dataUrl = assertString(value, 'image');
  if (!/^data:image\/(png|jpe?g|webp);base64,/i.test(dataUrl)) throw new Error('Unsupported image format');
  if (dataUrl.length > 15_000_000) throw new Error('Image is too large. Choose an image smaller than 10 MB.');
  return dataUrl;
}

function assertThumbnailTitleProvider(value: unknown): 'local' | 'lm-studio' {
  if (value === 'local' || value === 'lm-studio') return value;
  throw new Error('Invalid thumbnail title provider');
}

function assertThumbnailProject(value: unknown): import('../../shared/types').ThumbnailProject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid thumbnail project');
  const project = value as Partial<import('../../shared/types').ThumbnailProject>;
  if (typeof project.id !== 'string' || typeof project.name !== 'string' || !Array.isArray(project.layers))
    throw new Error('Invalid thumbnail project');
  if (
    typeof project.width !== 'number' ||
    typeof project.height !== 'number' ||
    !Number.isFinite(project.width) ||
    !Number.isFinite(project.height) ||
    project.width < 64 ||
    project.height < 64
  )
    throw new Error('Invalid thumbnail dimensions');
  if (
    project.imageModel !== undefined &&
    !['gpt-image-2', 'qwen-image-2.1-int8', 'minimax-h3-image-int8'].includes(project.imageModel)
  )
    throw new Error('Invalid image model');
  if (project.layers.length > 100) throw new Error('A thumbnail project cannot contain more than 100 layers');
  const serializedLength = JSON.stringify(value).length;
  if (serializedLength > 45_000_000)
    throw new Error('Thumbnail project data is too large. Remove some images before saving.');
  let imagePayloadLength = 0;
  for (const layer of project.layers) {
    if (!layer || typeof layer !== 'object') throw new Error('Invalid thumbnail layer');
    if (
      layer.generation &&
      (!['gpt-image-2', 'qwen-image-2.1-int8', 'minimax-h3-image-int8'].includes(layer.generation.model) ||
        typeof layer.generation.prompt !== 'string' ||
        layer.generation.prompt.length > 2000 ||
        !Number.isFinite(Date.parse(layer.generation.createdAt)))
    )
      throw new Error('Invalid image generation metadata');
    if (layer.imageDataUrl !== undefined) {
      if (typeof layer.imageDataUrl !== 'string' || !/^data:image\/(png|jpe?g|webp);base64,/i.test(layer.imageDataUrl))
        throw new Error('Invalid thumbnail image data');
      if (layer.imageDataUrl.length > 15_000_000)
        throw new Error('A thumbnail image is too large. Choose an image smaller than 10 MB.');
      imagePayloadLength += layer.imageDataUrl.length;
    }
  }
  if (imagePayloadLength > 40_000_000)
    throw new Error('Thumbnail project images are too large. Remove an image before saving.');
  return project as import('../../shared/types').ThumbnailProject;
}
