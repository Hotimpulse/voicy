import { app } from 'electron';
import { join } from 'node:path';

export function getVoicyIconPath(): string {
  // Native Windows APIs need a real file, outside app.asar.
  return app.isPackaged ? join(process.resourcesPath, 'icon.ico') : join(app.getAppPath(), 'build', 'icon.ico');
}
