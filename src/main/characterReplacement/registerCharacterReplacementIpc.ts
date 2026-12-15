import { dialog, ipcMain } from 'electron';
import type { ConfigStore } from '../config/configStore';
import type { JobManager } from '../jobs/jobManager';
import type { CharacterReplacementService } from './characterReplacementService';
import { validateCharacterReplacement } from '../../shared/characterReplacement';

export function registerCharacterReplacementIpc(
  service: CharacterReplacementService,
  config: ConfigStore,
  jobs: JobManager
): void {
  ipcMain.handle('character-replacement:settings', () => service.getSettings());
  ipcMain.handle('character-replacement:save-settings', (_, value: unknown) => service.saveSettings(value));
  ipcMain.handle('character-replacement:status', () => service.getStatus());
  ipcMain.handle('character-replacement:progress', () => service.getProgress());
  ipcMain.handle('character-replacement:start', () => service.startEngine());
  ipcMain.handle('character-replacement:install', () =>
    jobs.run('character-replacement', 'Install local H3 dependencies', (context) => service.install(context))
  );
  ipcMain.handle('character-replacement:generate', (_, value: unknown) => {
    const request = validateCharacterReplacement(value);
    return jobs.run(
      'character-replacement',
      request.preview ? 'Preview character replacement' : 'Render character replacement',
      (context) => service.generate(request, config.get(), context)
    );
  });
  ipcMain.handle('character-replacement:resume', (_, runId: unknown) => {
    if (typeof runId !== 'string' || !runId) throw new Error('Choose a saved render to resume.');
    return jobs.run('character-replacement', 'Resume character replacement', (context) =>
      service.resume(runId, config.get(), context)
    );
  });
  ipcMain.handle('character-replacement:video-duration', (_, path: unknown) => {
    if (typeof path !== 'string') throw new Error('Choose a local video.');
    return service.inspectVideo(path, config.get());
  });
  ipcMain.handle('character-replacement:pick', async (_, kind: unknown) => {
    if (!['source', 'target', 'comfyPath', 'modelDirectory', 'outputDirectory'].includes(String(kind)))
      throw new Error('Unknown file picker.');
    const folder = kind !== 'source' && kind !== 'target';
    const result = await dialog.showOpenDialog({
      title: folder
        ? 'Choose a local folder'
        : kind === 'source'
          ? 'Choose the replacement character'
          : 'Choose the driving video',
      properties: folder ? ['openDirectory', 'createDirectory'] : ['openFile'],
      filters: folder
        ? undefined
        : kind === 'source'
          ? [{ name: 'Character picture', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
          : [{ name: 'Video', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
}
