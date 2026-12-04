import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, chmod, mkdir, mkdtemp, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ProcessRunner } from '../jobs/processRunner';

export interface DownloadContext {
  signal: AbortSignal;
  update: (status: string, progress?: number) => void;
}

export class DownloaderRuntime {
  private installing = false;
  constructor(
    private readonly directory: string,
    private readonly processes = new ProcessRunner()
  ) {}

  async engine(configured: string): Promise<string> {
    if (configured.trim()) return configured.trim();
    const installed = join(this.directory, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
    try {
      await access(installed);
      return installed;
    } catch {
      return 'yt-dlp';
    }
  }

  async javascriptArgs(): Promise<string[]> {
    const deno = join(this.directory, process.platform === 'win32' ? 'deno.exe' : 'deno');
    try {
      await access(deno);
      return ['--js-runtimes', `deno:${deno}`];
    } catch {
      /* Try installed runtimes. */
    }
    try {
      const result = await this.processes.run({
        command: 'node',
        args: ['--version'],
        category: 'Node runtime',
        timeoutMs: 5000,
      });
      if (Number(result.stdout.trim().replace(/^v/, '').split('.')[0]) >= 22) return ['--js-runtimes', 'node'];
    } catch {
      /* Deno is yt-dlp's default runtime. */
    }
    try {
      const result = await this.processes.run({
        command: 'deno',
        args: ['--version'],
        category: 'Deno runtime',
        timeoutMs: 5000,
      });
      const version = /deno (\d+)\.(\d+)/.exec(result.stdout);
      if (version && (Number(version[1]) > 2 || (Number(version[1]) === 2 && Number(version[2]) >= 3)))
        return ['--js-runtimes', 'deno'];
    } catch {
      /* Status explains that setup is needed for YouTube. */
    }
    return [];
  }

  async install(context: DownloadContext): Promise<void> {
    if (this.installing) throw new Error('Downloader setup is already running');
    if (process.platform !== 'win32') throw new Error('Choose an installed yt-dlp executable on this platform');
    this.installing = true;
    let temporary: string | undefined;
    try {
      await mkdir(this.directory, { recursive: true });
      temporary = await mkdtemp(join(this.directory, 'setup-'));
      context.update('Downloading the latest yt-dlp', 5);
      const engine = await downloadReleaseAsset('yt-dlp/yt-dlp', 'yt-dlp.exe', temporary, context.signal);
      await this.processes.run({
        command: engine,
        args: ['--version'],
        category: 'yt-dlp setup',
        signal: context.signal,
        timeoutMs: 15000,
      });
      if (!(await this.javascriptArgs()).length) {
        context.update('Installing the YouTube JavaScript runtime', 55);
        const archive = await downloadReleaseAsset(
          'denoland/deno',
          'deno-x86_64-pc-windows-msvc.zip',
          temporary,
          context.signal
        );
        const destination = join(temporary, 'deno');
        const quote = (value: string): string => `'${value.replace(/'/g, "''")}'`;
        await this.processes.run({
          command: 'powershell.exe',
          args: [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(destination)}`,
          ],
          category: 'YouTube runtime setup',
          signal: context.signal,
          timeoutMs: 60000,
        });
        await this.processes.run({
          command: join(destination, 'deno.exe'),
          args: ['--version'],
          category: 'Deno setup',
          signal: context.signal,
          timeoutMs: 10000,
        });
        context.signal.throwIfAborted();
        await rename(join(destination, 'deno.exe'), join(this.directory, 'deno.exe'));
      }
      context.signal.throwIfAborted();
      await rename(engine, join(this.directory, 'yt-dlp.exe'));
      context.update('Downloader ready', 100);
    } finally {
      if (temporary) await rm(temporary, { recursive: true, force: true });
      this.installing = false;
    }
  }
}

async function downloadReleaseAsset(
  repository: string,
  name: string,
  directory: string,
  signal: AbortSignal
): Promise<string> {
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)]);
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
    signal: requestSignal,
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Voicy-Downloader' },
  });
  if (!response.ok) throw new Error(`Could not check downloader releases (HTTP ${response.status})`);
  const release = (await response.json()) as {
    assets: { name: string; browser_download_url: string; digest?: string }[];
  };
  const asset = release.assets.find((item) => item.name === name);
  if (!asset) throw new Error(`The official release does not contain ${name}`);
  let expected = asset.digest?.replace(/^sha256:/, '');
  if (!expected || !/^[a-f\d]{64}$/i.test(expected)) {
    const checksums = release.assets.find((item) => item.name === 'SHA2-256SUMS' || item.name === `${name}.sha256sum`);
    if (!checksums) throw new Error(`No SHA-256 checksum is available for ${name}`);
    const checksumResponse = await fetch(checksums.browser_download_url, { signal: requestSignal });
    if (!checksumResponse.ok) throw new Error('Could not download the release checksum');
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expected = new RegExp(`^([a-f\\d]{64})\\s+\\*?${escaped}\\s*$`, 'mi').exec(await checksumResponse.text())?.[1];
  }
  if (!expected) throw new Error(`Missing SHA-256 checksum for ${name}`);
  const download = await fetch(asset.browser_download_url, { signal: requestSignal });
  if (!download.ok || !download.body) throw new Error(`Could not download ${name} (HTTP ${download.status})`);
  const path = join(directory, `${randomUUID()}-${name}`);
  const file = await open(path, 'wx');
  const reader = download.body.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      requestSignal.throwIfAborted();
      await file.writeFile(value);
    }
  } finally {
    reader.releaseLock();
    await file.close();
  }
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex').toLowerCase() !== expected.toLowerCase())
    throw new Error(`${name} failed checksum verification`);
  if (process.platform !== 'win32') await chmod(path, 0o755);
  return path;
}
