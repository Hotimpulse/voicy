import { app } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateStatus } from '../../shared/types';

const { autoUpdater } = electronUpdater;
const CURRENT_VERSION = app.getVersion();

export class UpdateService {
  private status: UpdateStatus = {
    state: app.isPackaged ? 'checking' : 'current',
    currentVersion: CURRENT_VERSION,
    message: app.isPackaged ? 'Checking GitHub Releases…' : 'Updates are available in the installed app.',
  };
  private checkPromise?: Promise<UpdateStatus>;
  private updateStarted = false;

  constructor(
    private readonly onStatus: (status: UpdateStatus) => void,
    private readonly prepareForUpdate: () => void
  ) {
    // The arrow is the user's consent to download and install. The updater
    // still verifies the release metadata/checksum before running the installer.
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.autoRunAppAfterInstall = true;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.on('checking-for-update', () => {
      this.setStatus({ state: 'checking', progress: undefined, message: 'Checking GitHub Releases…' });
    });
    autoUpdater.on('update-available', (info) => {
      this.setStatus({
        state: 'available',
        latestVersion: info.version,
        latestDate: info.releaseDate,
        progress: undefined,
        message: `Voicy ${info.version} is available`,
      });
    });
    autoUpdater.on('update-not-available', () => {
      this.setStatus({
        state: 'current',
        latestVersion: undefined,
        latestDate: undefined,
        progress: undefined,
        message: 'Voicy is up to date',
      });
    });
    autoUpdater.on('download-progress', (progress) => {
      const percent = Number.isFinite(progress.percent) ? Math.round(progress.percent) : undefined;
      this.setStatus({
        state: 'updating',
        progress: percent,
        message: percent === undefined ? 'Downloading Voicy update…' : `Downloading Voicy update… ${percent}%`,
      });
    });
    autoUpdater.on('update-downloaded', (info) => {
      this.setStatus({
        state: 'updating',
        latestVersion: info.version,
        latestDate: info.releaseDate,
        progress: 100,
        message: `Installing Voicy ${info.version}…`,
      });
    });
    autoUpdater.on('update-cancelled', (info) => {
      this.updateStarted = false;
      this.setStatus({
        state: 'available',
        latestVersion: info.version,
        message: `Voicy ${info.version} is ready to download`,
        progress: undefined,
      });
    });
    autoUpdater.on('error', (error) => {
      this.setError(error);
    });
  }

  getStatus(): UpdateStatus {
    return this.status;
  }

  async check(): Promise<UpdateStatus> {
    if (this.updateStarted) return this.status;
    if (!app.isPackaged) {
      return this.setStatus({
        state: 'current',
        progress: undefined,
        message: 'Updates are available in the installed app.',
      });
    }
    if (this.checkPromise) return this.checkPromise;

    this.checkPromise = this.performCheck().finally(() => {
      this.checkPromise = undefined;
    });
    return this.checkPromise;
  }

  async start(): Promise<UpdateStatus> {
    if (this.updateStarted) return this.status;
    if (!app.isPackaged) {
      return this.setStatus({
        state: 'error',
        message: 'Updates are available from the installed Voicy app only.',
      });
    }

    const latest = this.status.state === 'available' ? this.status : await this.check();
    if (latest.state !== 'available' || !latest.latestVersion) return latest;

    this.updateStarted = true;
    this.setStatus({
      state: 'updating',
      progress: 0,
      message: `Downloading Voicy ${latest.latestVersion}…`,
    });

    try {
      await autoUpdater.downloadUpdate();
      this.setStatus({
        state: 'updating',
        progress: 100,
        message: `Installing Voicy ${latest.latestVersion}…`,
      });
      this.prepareForUpdate();
      // NSIS replaces the Windows installation; Squirrel.Mac applies the
      // staged update when the app restarts. Both platforms relaunch here.
      autoUpdater.quitAndInstall(true, true);
      return this.status;
    } catch (error) {
      return this.setError(error);
    }
  }

  private async performCheck(): Promise<UpdateStatus> {
    this.setStatus({ state: 'checking', progress: undefined, message: 'Checking GitHub Releases…' });

    try {
      const result = await autoUpdater.checkForUpdates();
      if (!result) {
        return this.setStatus({
          state: 'current',
          message: 'Release updates are not configured for this build.',
        });
      }
      return this.status;
    } catch (error) {
      return this.setError(error);
    }
  }

  private setError(error: unknown): UpdateStatus {
    this.updateStarted = false;
    return this.setStatus({
      state: 'error',
      progress: undefined,
      message: error instanceof Error ? `Update failed: ${error.message}` : 'Update failed.',
    });
  }

  private setStatus(next: Partial<UpdateStatus> & Pick<UpdateStatus, 'state' | 'message'>): UpdateStatus {
    this.status = { ...this.status, ...next, currentVersion: CURRENT_VERSION };
    this.onStatus(this.status);
    return this.status;
  }
}
