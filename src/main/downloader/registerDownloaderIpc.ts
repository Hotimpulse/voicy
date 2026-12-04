import { clipboard, dialog, ipcMain, shell } from 'electron';
import { mkdir } from 'node:fs/promises';
import type { ConfigStore } from '../config/configStore';
import type { JobManager } from '../jobs/jobManager';
import { buildMediaDownloadPlan, validateMediaUrl } from '../../shared/mediaDownload';
import type { MediaDownloadRequest } from '../../shared/types';
import type { MediaDownloader } from './mediaDownloader';

export function registerDownloaderIpc(downloader: MediaDownloader, configStore: ConfigStore, jobs: JobManager): void {
  ipcMain.handle('downloader:status', () => downloader.getStatus(configStore.get()));
  ipcMain.handle('downloader:history', () => downloader.listHistory());
  ipcMain.handle('downloader:clipboard', () => clipboard.readText());
  ipcMain.handle('downloader:inspect', (_, url: unknown) => {
    const validated = validateMediaUrl(url);
    const settings = configStore.get();
    return jobs.run('downloader', 'inspect', (context) => downloader.inspect(validated, settings, context));
  });
  ipcMain.handle('downloader:preview', (_, url: unknown) => {
    const validated = validateMediaUrl(url);
    const settings = configStore.get();
    return jobs.run('downloader', 'preview', (context) => downloader.preview(validated, settings, context));
  });
  ipcMain.handle('downloader:release-preview', (_, path: unknown) => {
    if (typeof path !== 'string') throw new Error('Invalid preview path');
    return downloader.releasePreview(path);
  });
  ipcMain.handle('downloader:download', (_, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid download request');
    const request = value as MediaDownloadRequest;
    const url = validateMediaUrl(request.url);
    if (request.clip && (typeof request.clip !== 'object' || Array.isArray(request.clip)))
      throw new Error('Invalid clip range');
    buildMediaDownloadPlan(request);
    const settings = configStore.get();
    return jobs.run('downloader', 'download', (context) => downloader.download({ ...request, url }, settings, context));
  });
  ipcMain.handle('downloader:batch', (_, url: unknown, count: unknown) => {
    const validated = validateMediaUrl(url);
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 1000)
      throw new Error('Choose between 1 and 1000 recent videos');
    const settings = configStore.get();
    return jobs.run('downloader', 'batch', (context) => downloader.batch(validated, count, settings, context));
  });
  ipcMain.handle('downloader:install', async () => {
    await jobs.run('downloader', 'setup', (context) => downloader.install(context));
    // The managed executable takes precedence after an explicit install/update.
    await configStore.patch({ key: 'downloader', value: { ytDlpPath: '' } });
    return downloader.getStatus(configStore.get());
  });
  ipcMain.handle('downloader:open-folder', async () => {
    const path = downloader.outputDirectory(configStore.get());
    await mkdir(path, { recursive: true });
    const error = await shell.openPath(path);
    if (error) throw new Error(error);
    return path;
  });
  ipcMain.handle('downloader:pick-folder', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose download folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('downloader:pick-executable', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose yt-dlp executable',
      properties: ['openFile'],
      filters: [{ name: 'Executable', extensions: ['exe'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
}
