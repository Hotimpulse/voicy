import { app } from 'electron';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { UpdateStatus } from '../../shared/types';

declare const __VOICY_BUILD_COMMIT__: string;

const REPOSITORY_URL = 'https://github.com/Hotimpulse/voicy.git';
const BRANCH = 'main';
const COMMITS_API_URL = 'https://api.github.com/repos/Hotimpulse/voicy/commits/main';
const CURRENT_COMMIT = __VOICY_BUILD_COMMIT__;

interface GitHubCommitResponse {
  sha?: unknown;
  commit?: {
    author?: {
      date?: unknown;
    };
  };
}

export class UpdateService {
  private status: UpdateStatus = {
    state: 'checking',
    currentCommit: CURRENT_COMMIT,
    message: 'Checking for updates…',
  };
  private checkPromise?: Promise<UpdateStatus>;
  private updateStarted = false;

  constructor(
    private readonly onStatus: (status: UpdateStatus) => void,
    private readonly prepareForUpdate: () => void
  ) {}

  getStatus(): UpdateStatus {
    return this.status;
  }

  async check(): Promise<UpdateStatus> {
    if (this.status.state === 'updating') return this.status;
    if (this.checkPromise) return this.checkPromise;

    this.checkPromise = this.checkLatest().finally(() => {
      this.checkPromise = undefined;
    });
    return this.checkPromise;
  }

  async start(): Promise<UpdateStatus> {
    if (this.updateStarted) return this.status;
    if (!app.isPackaged) {
      return this.setStatus({
        state: 'error',
        message:
          'Updates are available from the installed Voicy app only. Build or install a release to test the updater.',
      });
    }

    const latest = this.status.state === 'available' ? this.status : await this.check();
    if (latest.state !== 'available' || !latest.latestCommit) return latest;

    const scriptPath = app.isPackaged
      ? join(process.resourcesPath, 'voicy-update.ps1')
      : join(app.getAppPath(), 'resources', 'voicy-update.ps1');
    if (!existsSync(scriptPath)) {
      return this.setStatus({
        state: 'error',
        message: 'The Voicy updater is not included in this build. Install the latest installer first.',
      });
    }

    this.updateStarted = true;
    const repoPath = app.isPackaged ? join(app.getPath('userData'), 'update-source') : app.getAppPath();
    const executablePath = app.isPackaged ? app.getPath('exe') : '';
    const updateStatus = this.setStatus({
      state: 'updating',
      latestCommit: latest.latestCommit,
      latestDate: latest.latestDate,
      message: 'Preparing the Voicy update…',
    });

    try {
      const updater = await spawnUpdater(
        'powershell.exe',
        [
          '-NoLogo',
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          scriptPath,
          '-RepoUrl',
          REPOSITORY_URL,
          '-Branch',
          BRANCH,
          '-RepoPath',
          repoPath,
          '-ParentPid',
          String(process.pid),
          '-ExpectedCommit',
          latest.latestCommit,
          '-AppExePath',
          executablePath,
        ],
        { detached: true, stdio: 'ignore', windowsHide: true }
      );
      updater.unref();
      this.prepareForUpdate();
      app.quit();
      return updateStatus;
    } catch (error) {
      this.updateStarted = false;
      return this.setStatus({
        state: 'error',
        message:
          error instanceof Error
            ? `Could not start the Voicy updater: ${error.message}`
            : 'Could not start the Voicy updater.',
      });
    }
  }

  private async checkLatest(): Promise<UpdateStatus> {
    this.setStatus({ state: 'checking', message: 'Checking GitHub for updates…' });

    try {
      const response = await fetch(COMMITS_API_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Voicy Update Checker',
        },
      });
      if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);

      const payload = (await response.json()) as GitHubCommitResponse;
      const latestCommit = typeof payload.sha === 'string' ? payload.sha : '';
      if (!/^[a-f0-9]{40}$/i.test(latestCommit)) throw new Error('GitHub did not return a full commit SHA');

      const latestDate = payload.commit?.author?.date;
      const isCurrent = CURRENT_COMMIT !== 'unknown' && CURRENT_COMMIT === latestCommit;
      return this.setStatus({
        state: isCurrent ? 'current' : 'available',
        latestCommit,
        latestDate: typeof latestDate === 'string' ? latestDate : undefined,
        message: isCurrent ? 'Voicy is up to date' : 'A newer Voicy version is available',
      });
    } catch (error) {
      return this.setStatus({
        state: 'error',
        message: error instanceof Error ? `Update check failed: ${error.message}` : 'Update check failed.',
      });
    }
  }

  private setStatus(
    next: Omit<UpdateStatus, 'currentCommit'> & Partial<Pick<UpdateStatus, 'currentCommit'>>
  ): UpdateStatus {
    this.status = { ...this.status, ...next, currentCommit: CURRENT_COMMIT };
    this.onStatus(this.status);
    return this.status;
  }
}

function spawnUpdater(command: string, args: string[], options: Parameters<typeof spawn>[2]): Promise<ChildProcess> {
  return new Promise<ChildProcess>((resolve, reject) => {
    let settled = false;
    const child = spawn(command, args, options);
    child.once('spawn', () => {
      settled = true;
      resolve(child);
    });
    child.once('error', (error) => {
      if (settled) {
        console.error('Voicy updater failed after launch', error);
        return;
      }
      reject(error);
    });
  });
}
