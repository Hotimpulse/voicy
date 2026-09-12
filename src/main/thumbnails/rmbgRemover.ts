import { app } from 'electron';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { spawn } from 'node:child_process';
import type { AppConfig } from '../../shared/types';

const RMBG_MODEL_REVISION = '94cba2d85601297da7332f9882f313bd339d1a1d';

export async function removeThumbnailBackground(
  sourceDataUrl: string,
  config: AppConfig,
  huggingFaceToken?: string,
  signal?: AbortSignal
): Promise<string> {
  const matches = /^data:image\/(?:png|jpeg|webp);base64,([a-z0-9+/=]+)$/i.exec(sourceDataUrl);
  if (!matches) throw new Error('Choose a PNG, JPEG, or WebP image before removing its background.');
  const workDirectory = await mkdtemp(join(app.getPath('userData'), 'thumbnail-rmbg-'));
  const inputPath = join(workDirectory, 'input.png');
  const outputPath = join(workDirectory, 'output.png');
  try {
    await writeFile(inputPath, Buffer.from(matches[1], 'base64'));
    const scriptPath = app.isPackaged
      ? join(process.resourcesPath, 'rmbg_worker.py')
      : join(app.getAppPath(), 'resources', 'rmbg_worker.py');
    const pythonPath = getRmbgPythonPath();
    if (!existsSync(pythonPath))
      throw new Error(
        'RMBG 2.0 is not installed yet. Choose Install RMBG first to create its isolated local environment.'
      );
    const modelMarker = join(app.getPath('userData'), 'thumbnail-rmbg-model.ready');
    const installedRevision = await readFile(modelMarker, 'utf-8')
      .then((value) => value.trim())
      .catch(() => '');
    if (installedRevision !== RMBG_MODEL_REVISION) {
      if (!huggingFaceToken?.trim()) {
        throw new Error('RMBG 2.0 needs a Hugging Face read token the first time it downloads the pinned model.');
      }
      await runPython(
        pythonPath,
        ['-u', scriptPath, '--download-model'],
        undefined,
        { HF_TOKEN: huggingFaceToken.trim() },
        signal
      );
      await writeFile(modelMarker, `${RMBG_MODEL_REVISION}\n`, 'utf-8');
    }
    await runPython(
      pythonPath,
      ['-u', scriptPath, '--remove-background', inputPath, outputPath],
      undefined,
      {
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
      },
      signal
    );
    const image = await readFile(outputPath);
    return `data:image/png;base64,${image.toString('base64')}`;
  } catch (error) {
    if (signal?.aborted) throw new Error('RMBG background removal cancelled');
    const message = error instanceof Error ? error.message : String(error);
    if (
      /not a local folder and is not a valid model identifier|gated repo|repository is gated|local_files_only/i.test(
        message
      )
    ) {
      throw new Error(
        'RMBG 2.0 requires free Hugging Face access. Open https://huggingface.co/briaai/RMBG-2.0, accept its non-commercial terms, create a read token, and save it in Thumbnail Studio before trying again.'
      );
    }
    throw new Error(
      `${message}\n\nRMBG 2.0 needs a Python environment with torch, torchvision, transformers, pillow, kornia, and timm. Configure that Python executable in Settings → Chat TTS. The first run downloads the model.`
    );
  } finally {
    await rm(workDirectory, { recursive: true, force: true });
  }
}

export async function installThumbnailRmbgDependencies(
  config: AppConfig,
  onProgress?: (message: string) => void,
  signal?: AbortSignal
): Promise<void> {
  const pythonPath = await ensureRmbgRuntime(config, onProgress, signal);
  onProgress?.('Checking the isolated RMBG Python packages…');
  const requirementsPath = app.isPackaged
    ? join(process.resourcesPath, 'rmbg-requirements.txt')
    : join(app.getAppPath(), 'resources', 'rmbg-requirements.txt');
  if (!existsSync(requirementsPath))
    throw new Error('The pinned RMBG Python requirements file is missing from this build.');
  await runPython(
    pythonPath,
    ['-m', 'pip', 'install', '--disable-pip-version-check', '-r', requirementsPath],
    (line) => {
      const message = describePipProgress(line);
      if (message) onProgress?.(message);
    },
    undefined,
    signal
  );
  onProgress?.('Finalizing RMBG 2.0 setup…');
}

async function ensureRmbgRuntime(
  config: AppConfig,
  onProgress?: (message: string) => void,
  signal?: AbortSignal
): Promise<string> {
  const pythonPath = getRmbgPythonPath();
  if (existsSync(pythonPath)) return pythonPath;
  const basePythonPath = resolvePythonPath(config.chatTts.pythonPath);
  const runtimeDirectory = join(app.getPath('userData'), 'thumbnail-rmbg-python');
  onProgress?.('Creating an isolated Python environment for RMBG 2.0…');
  await runPython(basePythonPath, ['-m', 'venv', runtimeDirectory], undefined, undefined, signal);
  if (!existsSync(pythonPath)) throw new Error("RMBG 2.0's isolated Python environment could not be created.");
  return pythonPath;
}

function getRmbgPythonPath(): string {
  return process.platform === 'win32'
    ? join(app.getPath('userData'), 'thumbnail-rmbg-python', 'Scripts', 'python.exe')
    : join(app.getPath('userData'), 'thumbnail-rmbg-python', 'bin', 'python');
}

function resolvePythonPath(configuredPath: string): string {
  const value = configuredPath.trim();
  if (!value) return 'python';
  return isAbsolute(value) ? value : join(app.getAppPath(), value);
}

function runPython(
  command: string,
  args: string[],
  onOutput?: (line: string) => void,
  environment?: NodeJS.ProcessEnv,
  signal?: AbortSignal
): Promise<void> {
  if (/[\\/]/.test(command) && !existsSync(command)) throw new Error(`Python executable not found: ${command}`);
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('RMBG operation cancelled'));
      return;
    }
    const childEnvironment = { ...process.env };
    delete childEnvironment.HF_TOKEN;
    if (environment) Object.assign(childEnvironment, environment);
    const child = spawn(command, args, { windowsHide: true, env: childEnvironment });
    const onAbort = (): void => {
      child.kill();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const cleanup = (): void => signal?.removeEventListener('abort', onAbort);
    let output = '';
    let errorOutput = '';
    const capture = (chunk: Buffer, isError = false): void => {
      const text = chunk.toString();
      if (isError) errorOutput += text;
      else output += text;
      for (const line of text.split(/\r?\n|\r/)) if (line.trim()) onOutput?.(line.trim());
    };
    child.stdout.on('data', (chunk: Buffer) => capture(chunk));
    child.stderr.on('data', (chunk: Buffer) => capture(chunk, true));
    child.once('error', (error) => {
      cleanup();
      reject(error);
    });
    child.once('close', (code) => {
      cleanup();
      if (signal?.aborted) {
        reject(new Error('RMBG operation cancelled'));
        return;
      }
      if (code === 0) return resolve();
      const workerMessage = output.split('VOICY_JSON:').at(-1)?.trim();
      let details = '';
      try {
        details = JSON.parse(workerMessage ?? '{}').error ?? '';
      } catch {
        /* retain stderr below */
      }
      reject(new Error(details || errorOutput.trim() || `RMBG worker exited with code ${code}.`));
    });
  });
}

function describePipProgress(line: string): string | undefined {
  if (/^Collecting\s+/i.test(line)) return `Finding ${line.replace(/^Collecting\s+/i, '')}…`;
  if (/^Downloading\s+/i.test(line)) return `Downloading ${line.replace(/^Downloading\s+/i, '')}…`;
  if (/^Installing collected packages/i.test(line)) return 'Installing downloaded Python packages…';
  if (/^Successfully installed\b/i.test(line)) return 'Python packages installed; completing setup…';
  if (/^Requirement already satisfied:/i.test(line)) return 'Checking the existing Python packages…';
  if (/^Preparing metadata/i.test(line) || /^Building wheel/i.test(line)) return 'Preparing Python packages…';
  return undefined;
}
