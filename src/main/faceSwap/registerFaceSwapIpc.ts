import { dialog, ipcMain } from 'electron';
import type { ConfigStore } from '../config/configStore';
import type { JobManager } from '../jobs/jobManager';
import { faceSwapModels, validateFaceSwapRequest, type FaceSwapModel } from '../../shared/faceSwap';
import type { FaceSwapService } from './faceSwapService';

export function registerFaceSwapIpc(service: FaceSwapService, config: ConfigStore, jobs: JobManager): void {
  ipcMain.handle('face-swap:settings', () => service.getSettings());
  ipcMain.handle('face-swap:save-settings', (_, value: unknown) => service.saveSettings(value));
  ipcMain.handle('face-swap:status', () => service.getStatus(config.get()));
  ipcMain.handle('face-swap:install', async (_, model: unknown) => {
    if (!faceSwapModels.some((item) => item.id === model)) throw new Error('Unsupported face swap model.');
    await jobs.run('face-swap', `Install ${model}`, (context) =>
      service.install(model as FaceSwapModel, config.get(), context)
    );
    return service.getStatus(config.get());
  });
  ipcMain.handle('face-swap:generate', (_, value: unknown) => {
    const request = validateFaceSwapRequest(value);
    return jobs.run('face-swap', request.preview ? 'Preview face swap' : 'Render face swap', (context) =>
      service.generate(request, config.get(), context)
    );
  });
  ipcMain.handle('face-swap:pick', async (_, kind: unknown) => {
    if (!['source', 'target', 'root', 'output'].includes(String(kind))) throw new Error('Unknown file picker.');
    const folder = kind === 'root' || kind === 'output';
    const result = await dialog.showOpenDialog({
      title:
        kind === 'source'
          ? 'Choose a source portrait'
          : kind === 'target'
            ? 'Choose the target video'
            : 'Choose a folder',
      properties: folder ? ['openDirectory', 'createDirectory'] : ['openFile'],
      filters: folder
        ? undefined
        : kind === 'source'
          ? [{ name: 'Portrait', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
          : [{ name: 'Video', extensions: ['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'] }],
    });
    return result.canceled ? '' : result.filePaths[0];
  });
}
