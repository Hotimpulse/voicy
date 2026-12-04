import { dialog, ipcMain, shell } from 'electron';
import { mkdir } from 'node:fs/promises';
import type { ConfigStore } from '../config/configStore';
import type { JobManager } from '../jobs/jobManager';
import {
  findSoundEffectsModel,
  validateSoundEffectsBatchRequest,
  validateSoundEffectsRequest,
  type SoundEffectsSettings,
} from '../../shared/soundEffects';
import type { SoundEffectsService } from './soundEffectsService';

export function registerSoundEffectsIpc(
  service: SoundEffectsService,
  configStore: ConfigStore,
  jobs: JobManager
): void {
  ipcMain.handle('sound-effects:status', () => service.getStatus(configStore.get()));
  ipcMain.handle('sound-effects:save-settings', (_, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid sound effects settings');
    return service.saveSettings(value as Partial<SoundEffectsSettings>);
  });
  ipcMain.handle('sound-effects:install', async (_, modelId: unknown) => {
    const model = findSoundEffectsModel(modelId);
    const config = configStore.get();
    await jobs.run('sound-effects', `install ${model.id}`, (context) => service.install(model.id, config, context));
    return service.getStatus(configStore.get());
  });
  ipcMain.handle('sound-effects:generate', (_, value: unknown) => {
    const request = validateSoundEffectsRequest(value);
    const config = configStore.get();
    return jobs.run('sound-effects', `generate ${request.model}`, (context) =>
      service.generate(request, config, context)
    );
  });
  ipcMain.handle('sound-effects:batch', (_, value: unknown) => {
    const request = validateSoundEffectsBatchRequest(value);
    const config = configStore.get();
    return jobs.run('sound-effects', 'batch', (context) => service.batch(request, config, context));
  });
  ipcMain.handle('sound-effects:pick-list', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Choose a sound list',
      properties: ['openFile'],
      filters: [{ name: 'Sound list', extensions: ['json'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('sound-effects:pick-folder', async (_, purpose: unknown) => {
    const result = await dialog.showOpenDialog({
      title: purpose === 'root' ? 'Choose the folder for sound models' : 'Choose the sound effects output folder',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
  ipcMain.handle('sound-effects:open-output', async () => {
    const { outputDirectory } = await service.getSettings();
    await mkdir(outputDirectory, { recursive: true });
    const error = await shell.openPath(outputDirectory);
    if (error) throw new Error(error);
    return outputDirectory;
  });
}
