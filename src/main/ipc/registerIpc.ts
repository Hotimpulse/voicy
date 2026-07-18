import { app, clipboard, dialog, ipcMain, Menu, shell } from "electron";
import type { ConfigStore } from "../config/configStore";
import type { DictationController } from "../dictation/dictationController";
import type { ModelManager } from "../models/modelManager";
import type { MusicLoopGenerator } from "../audio/musicLoopGenerator";
import type { RecordingStore } from "../recordings/recordingStore";
import type { WhisperRuntimeManager } from "../runtime/whisperRuntimeManager";
import type { LmStudioSummarizer } from "../summaries/lmStudioSummarizer";
import type { ChatTtsController } from "../chatTts/chatTtsController";
import type { VideoRoughCutGenerator } from "../video/videoRoughCutGenerator";
import type { VideoSubtitleGenerator } from "../video/videoSubtitleGenerator";
import type { WindowManager } from "../windows/windowManager";
import type { JobManager } from "../jobs/jobManager";
import type { AppConfigPatch, MusicLoopOptions, RoughCutOptions, RoughCutScriptItem, TranscribeAudioPayload, VideoSubtitleOptions } from "../../shared/types";
import { WHISPER_MODELS } from "../../shared/whisperModels";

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
  jobs: JobManager;
}

export function registerIpc({ configStore, windows, models, runtime, dictation, recordings, summarizer, videoSubtitles, videoRoughCut, musicLoop, chatTts, jobs }: IpcServices): void {
  ipcMain.handle("config:get", () => configStore.get());
  ipcMain.handle("config:patch", (_, patch: AppConfigPatch) => configStore.patch(assertConfigPatch(patch)));
  ipcMain.handle("models:list", () => WHISPER_MODELS);
  ipcMain.handle("models:status", (_, modelId: string) => models.getStatus(assertModelId(modelId)));
  ipcMain.handle("models:folder", () => models.getModelsDir());
  ipcMain.handle("models:reveal-folder", () => shell.openPath(models.getModelsDir()));
  ipcMain.handle("models:download", (_, modelId: string) => jobs.run("models", "download", () =>
    models.download(assertModelId(modelId), (progress) => windows.sendDownloadProgress(progress))));
  ipcMain.handle("runtime:status", () => runtime.getStatus());
  ipcMain.handle("runtime:install", () => jobs.run("runtime", "install", () => runtime.install((progress) => windows.sendDownloadProgress(progress))));
  ipcMain.handle("runtime:reveal-folder", async () => {
    const status = await runtime.getStatus();
    return shell.openPath(status.folder);
  });
  ipcMain.handle("dialog:pick-executable", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose whisper-cli.exe",
      properties: ["openFile"],
      filters: [{ name: "Windows executable", extensions: ["exe"] }]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dialog:pick-ffmpeg", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose ffmpeg.exe",
      properties: ["openFile"],
      filters: [{ name: "Windows executable", extensions: ["exe"] }]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dialog:pick-subtitle-video", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose a video file",
      properties: ["openFile"],
      filters: [{ name: "Video files", extensions: ["mp4", "mov"] }]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dialog:pick-rough-cut-video", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose a video file for rough cut",
      properties: ["openFile"],
      filters: [{ name: "Video files", extensions: ["mp4", "mov", "mkv"] }]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dialog:pick-audio", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose a song",
      properties: ["openFile"],
      filters: [{ name: "Audio files", extensions: ["mp3", "wav", "m4a", "aac", "flac", "aif", "aiff", "ogg", "opus", "wma"] }]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dialog:pick-voice-reference", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose an F5-TTS voice reference",
      properties: ["openFile"],
      filters: [{ name: "Audio files", extensions: ["wav", "flac", "mp3", "m4a", "ogg"] }]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dialog:pick-python", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose the F5-TTS Python executable",
      properties: ["openFile"],
      filters: [{ name: "Python executable", extensions: ["exe"] }]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dialog:pick-output-folder", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose subtitle output folder",
      properties: ["openDirectory", "createDirectory"]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dialog:pick-rough-cut-output-folder", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose rough cut output folder",
      properties: ["openDirectory", "createDirectory"]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dialog:pick-music-output-folder", async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose music output folder",
      properties: ["openDirectory", "createDirectory"]
    });
    return result.canceled ? "" : result.filePaths[0];
  });
  ipcMain.handle("dictation:start", () => dictation.startRecording());
  ipcMain.handle("dictation:state", () => dictation.getSnapshot());
  ipcMain.handle("jobs:list", () => jobs.list());
  ipcMain.handle("jobs:cancel", (_, id: string) => jobs.cancel(assertString(id, "job id")));
  ipcMain.handle("dictation:stop", () => dictation.stopRecording());
  ipcMain.handle("dictation:toggle", () => dictation.toggleRecording());
  ipcMain.handle("dictation:no-audio", (_, sessionId?: string) => dictation.finishWithoutAudio(sessionId));
  ipcMain.handle("dictation:error", (_, message: string, sessionId?: string) => dictation.setError(assertString(message, "error message"), sessionId));
  ipcMain.handle("dictation:transcribe", (_, payload: TranscribeAudioPayload) => dictation.transcribeAndPaste(payload));
  ipcMain.handle("recordings:list", () => recordings.list());
  ipcMain.handle("recordings:list-all", () => recordings.list(true));
  ipcMain.handle("recordings:copy", async (_, id: string) => {
    const text = await recordings.read(id);
    clipboard.writeText(text);
    return text;
  });
  ipcMain.handle("recordings:read", (_, id: string) => recordings.read(id));
  ipcMain.handle("recordings:write", (_, id: string, text: string) => recordings.write(id, text));
  ipcMain.handle("recordings:rename", (_, id: string, nextName: string) => recordings.rename(id, nextName));
  ipcMain.handle("recordings:delete", (_, id: string) => recordings.delete(id));
  ipcMain.handle("recordings:reveal-folder", () => shell.openPath(recordings.getFolder()));
  ipcMain.handle("summaries:list-models", () => summarizer.listModels(configStore.get()));
  ipcMain.handle("summaries:generate", async (_, recordingId: string) => {
    const transcript = await recordings.read(recordingId);
    return jobs.run("summaries", "generate", async ({ signal }) => {
      const summary = await summarizer.summarize(transcript, configStore.get(), signal);
      const file = await recordings.saveSummary(recordingId, summary);
      return { file, text: summary };
    });
  });
  ipcMain.handle("video-subtitles:generate", async (_, videoPath: string, options: VideoSubtitleOptions) => {
    assertString(videoPath, "video path");
    assertObject(options, "subtitle options");
    try {
      return await jobs.run("video-subtitles", "generate", ({ signal }) =>
        videoSubtitles.generate(videoPath, options, configStore.get(), (progress) => windows.sendVideoSubtitleProgress(progress), signal));
    } catch (error) {
      windows.sendVideoSubtitleProgress({
        stage: "error",
        message: error instanceof Error ? error.message : "Subtitle generation failed"
      });
      throw error;
    }
  });
  ipcMain.handle("video-subtitles:reveal", (_, path: string) => {
    shell.showItemInFolder(path);
    return path;
  });
  ipcMain.handle("rough-cut:generate", async (_, videoPath: string, options: RoughCutOptions) => {
    assertString(videoPath, "video path");
    assertObject(options, "rough-cut options");
    try {
      return await videoRoughCut.generate(videoPath, options, configStore.get(), (progress) => windows.sendRoughCutProgress(progress));
    } catch (error) {
      windows.sendRoughCutProgress({
        stage: "error",
        message: error instanceof Error ? error.message : "Rough cut generation failed"
      });
      throw error;
    }
  });
  ipcMain.handle("rough-cut:analyze", async (_, videoPath: string, options: RoughCutOptions) => {
    assertString(videoPath, "video path");
    assertObject(options, "rough-cut options");
    try {
      return await videoRoughCut.analyze(videoPath, options, configStore.get(), (progress) => windows.sendRoughCutProgress(progress));
    } catch (error) {
      windows.sendRoughCutProgress({
        stage: "error",
        message: error instanceof Error ? error.message : "Rough cut analysis failed"
      });
      throw error;
    }
  });
  ipcMain.handle("rough-cut:render-approved", async (_, videoPath: string, options: RoughCutOptions, items: RoughCutScriptItem[]) => {
    assertString(videoPath, "video path");
    assertObject(options, "rough-cut options");
    if (!Array.isArray(items)) throw new Error("Invalid rough-cut script");
    try {
      return await videoRoughCut.renderApproved(videoPath, options, items, configStore.get(), (progress) => windows.sendRoughCutProgress(progress));
    } catch (error) {
      windows.sendRoughCutProgress({
        stage: "error",
        message: error instanceof Error ? error.message : "Approved rough cut failed"
      });
      throw error;
    }
  });
  ipcMain.handle("rough-cut:reveal", (_, path: string) => {
    shell.showItemInFolder(path);
    return path;
  });
  ipcMain.handle("music-loop:generate", async (_, audioPath: string, options: MusicLoopOptions) => {
    assertString(audioPath, "audio path");
    assertObject(options, "music-loop options");
    try {
      return await musicLoop.generate(audioPath, options, configStore.get(), (progress) => windows.sendMusicLoopProgress(progress));
    } catch (error) {
      windows.sendMusicLoopProgress({
        stage: "error",
        message: error instanceof Error ? error.message : "Music extension failed"
      });
      throw error;
    }
  });
  ipcMain.handle("music-loop:reveal", (_, path: string) => {
    shell.showItemInFolder(path);
    return path;
  });
  ipcMain.handle("chat-tts:status", () => chatTts.getStatus());
  ipcMain.handle("chat-tts:test-voice", (_, text?: string) => chatTts.testVoice(text));
  ipcMain.handle("chat-tts:reconnect", () => chatTts.reconfigure(true));
  ipcMain.handle("overlay:move-by", (_, deltaX: number, deltaY: number) => windows.moveOverlayBy(deltaX, deltaY));
  ipcMain.handle("app:show-context-menu", () => {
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
    ]).popup();
  });
}

function assertConfigPatch(value: unknown): AppConfigPatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid configuration patch");
  const patch = value as { key?: unknown; value?: unknown };
  const keys = new Set(["activationMode", "hotkey", "summaries", "output", "local", "videoSubtitles", "roughCut", "musicLoop", "chatTts", "audio", "overlay"]);
  if (typeof patch.key !== "string" || !keys.has(patch.key)) throw new Error("Invalid configuration section");
  if ((patch.key === "activationMode" || patch.key === "hotkey") ? typeof patch.value !== "string" : (!patch.value || typeof patch.value !== "object" || Array.isArray(patch.value))) {
    throw new Error("Invalid configuration patch value");
  }
  return value as AppConfigPatch;
}

function assertString(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`Invalid ${name}`);
  return value;
}

function assertObject(value: unknown, name: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`Invalid ${name}`);
}

function assertModelId(value: unknown): string {
  const id = assertString(value, "model id");
  if (!WHISPER_MODELS.some((model) => model.id === id)) throw new Error("Unknown model id");
  return id;
}
