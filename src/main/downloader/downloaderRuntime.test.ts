import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { DownloaderRuntime } from './downloaderRuntime';
import { ProcessRunner } from '../jobs/processRunner';

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true });
});

async function runtimeFixture(checksumMatches = true) {
  const directory = await mkdtemp(join(tmpdir(), 'voicy-runtime-test-'));
  directories.push(directory);
  const bytes = new Uint8Array([77, 90, 1, 2, 3, 4]);
  const digest = checksumMatches ? createHash('sha256').update(bytes).digest('hex') : '0'.repeat(64);
  const processes = new ProcessRunner();
  vi.spyOn(processes, 'run').mockResolvedValue({ stdout: 'v24.0.0', stderr: '', exitCode: 0 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.includes('/releases/latest')
        ? new Response(
            JSON.stringify({
              assets: [
                {
                  name: 'yt-dlp.exe',
                  browser_download_url: 'https://example.com/yt-dlp.exe',
                  digest: `sha256:${digest}`,
                },
              ],
            })
          )
        : new Response(bytes)
    )
  );
  return { runtime: new DownloaderRuntime(directory, processes), directory, bytes };
}

it.runIf(process.platform === 'win32')(
  'verifies a downloaded engine and publishes it without a Python installation',
  async () => {
    const { runtime, directory, bytes } = await runtimeFixture();
    await runtime.install({ signal: new AbortController().signal, update: () => undefined });
    expect(await runtime.engine('')).toBe(join(directory, 'yt-dlp.exe'));
    expect(new Uint8Array(await readFile(join(directory, 'yt-dlp.exe')))).toEqual(bytes);
    expect(await readdir(directory)).toEqual(['yt-dlp.exe']);
  }
);

it.runIf(process.platform === 'win32')(
  'rejects a mismatched executable checksum and removes temporary setup files',
  async () => {
    const { runtime, directory } = await runtimeFixture(false);
    await expect(runtime.install({ signal: new AbortController().signal, update: () => undefined })).rejects.toThrow(
      'checksum verification'
    );
    expect(await readdir(directory)).toEqual([]);
  }
);
