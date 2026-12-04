import { ipcMain } from 'electron';
import type { JobManager } from '../jobs/jobManager';
import type { ModelRepositoryService } from './modelRepositoryService';

export function registerModelRepositoryIpc(service: ModelRepositoryService, jobs: JobManager): void {
  ipcMain.handle('model-repositories:list', () => service.list());
  ipcMain.handle('model-repositories:check', (_, id: unknown) =>
    jobs.run('model-repositories', 'Check model sources', (context) => service.check(id, context))
  );
  ipcMain.handle('model-repositories:update', (_, id: unknown, revision: unknown) =>
    jobs.run('model-repositories', 'Update model', (context) => service.update(id, revision, context))
  );
  ipcMain.handle('model-repositories:rollback', (_, id: unknown) =>
    jobs.run('model-repositories', 'Roll back model', (context) => service.rollback(id, context))
  );
}
