import { app } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import WebSocket from 'ws';
import type { AppConfig, ChatTtsCredentialsStatus, ChatTtsStatus } from '../../shared/types';
import { QWEN_CUSTOM_VOICE_SPEAKERS, QWEN_TTS_LANGUAGES } from '../../shared/qwenTts';
import type { ConfigStore } from '../config/configStore';
import type { WindowManager } from '../windows/windowManager';
import { ProcessRunner } from '../jobs/processRunner';
import type { ChatTtsCredentialStore } from './chatTtsCredentialStore';
import { modelRepositoryManifest, selectedModelVersion } from '../models/modelRepositorySelection';

interface RelayChatMessage {
  type: 'chat' | 'chat_message';
  id?: string;
  user?: string;
  displayName?: string;
  text?: string;
}

interface QueueItem {
  id: string;
  text: string;
}

interface WorkerMessage {
  type: 'ready' | 'progress' | 'complete' | 'error' | 'fatal';
  id?: string;
  outputPath?: string;
  error?: string;
  message?: string;
}

export class ChatTtsController {
  private relay?: WebSocket;
  private worker?: ChildProcessWithoutNullStreams;
  private workerKey = '';
  private reconnectTimer?: NodeJS.Timeout;
  private reconnectAttempt = 0;
  private relayAuthenticated = false;
  private lastConfigKey = '';
  private stopped = false;
  private processing = false;
  private workerReady?: Promise<void>;
  private resolveWorkerReady?: () => void;
  private rejectWorkerReady?: (error: Error) => void;
  private readonly queue: QueueItem[] = [];
  private readonly workerRequests = new Map<
    string,
    { resolve: (path: string) => void; reject: (error: Error) => void; timeout: NodeJS.Timeout }
  >();
  private readonly seenIds = new Map<string, number>();
  private status: ChatTtsStatus = this.makeStatus('disabled', 'Chat read-aloud is disabled', false);

  constructor(
    private readonly configStore: ConfigStore,
    private readonly windows: WindowManager,
    private readonly credentials: ChatTtsCredentialStore
  ) {}

  getStatus(): ChatTtsStatus {
    return this.status;
  }

  getCredentialsStatus(): ChatTtsCredentialsStatus {
    return this.credentials.getStatus();
  }

  async saveRelayToken(token: string): Promise<ChatTtsCredentialsStatus> {
    const status = await this.credentials.setRelayToken(token);
    this.reconfigure(true);
    return status;
  }

  start(): void {
    this.stopped = false;
    void rm(join(app.getPath('temp'), 'voicy-chat-tts'), { recursive: true, force: true }).catch(() => undefined);
    this.reconfigure();
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.relay?.close();
    this.relay = undefined;
    this.stopWorker();
    this.queue.length = 0;
  }

  reconfigure(force = false): void {
    const configKey = JSON.stringify(this.configStore.get().chatTts);
    if (!force && configKey === this.lastConfigKey) return;
    this.lastConfigKey = configKey;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.relay?.close();
    this.relay = undefined;
    this.relayAuthenticated = false;
    this.reconnectAttempt = 0;

    const config = this.configStore.get().chatTts;
    if (!config.enabled) {
      this.stopWorker();
      this.setStatus('disabled', 'Chat read-aloud is disabled', false);
      return;
    }

    const error = validateConfig(config, this.credentials.getRelayToken());
    if (error) {
      this.setStatus('error', error, false);
      return;
    }
    this.connectRelay();
  }

  async testVoice(text = 'Chat read aloud is working.'): Promise<ChatTtsStatus> {
    const config = this.configStore.get().chatTts;
    const error = validateVoiceConfig(config);
    if (error) throw new Error(error);
    this.enqueue({ id: `test-${randomUUID()}`, text: prepareSpokenText(cleanText(text, config.maxCharacters)) });
    return this.status;
  }

  async exportVoice(text: string, outputPath: string): Promise<string> {
    const config = this.configStore.get().chatTts;
    const error = validateVoiceConfig(config);
    if (error) throw new Error(error);
    const cleanedText = cleanText(text, config.maxCharacters);
    if (!cleanedText) throw new Error('Enter voice test text');

    const item: QueueItem = {
      id: `export-${randomUUID()}`,
      text: prepareSpokenText(cleanedText),
    };
    let temporaryPath: string | undefined;
    this.setStatus('loading', `Generating WAV export with ${engineName(config)}`, this.relayAuthenticated, item.text);
    try {
      temporaryPath = await this.synthesize(item);
      await copyFile(temporaryPath, outputPath);
      this.setStatus('ready', 'Voice test exported as a WAV file', this.relayAuthenticated, item.text);
      return outputPath;
    } catch (exportError) {
      this.setStatus(
        'error',
        exportError instanceof Error ? exportError.message : 'WAV export failed',
        this.relayAuthenticated,
        item.text
      );
      throw exportError;
    } finally {
      if (temporaryPath) await rm(temporaryPath, { force: true }).catch(() => undefined);
    }
  }

  private connectRelay(): void {
    const config = this.configStore.get().chatTts;
    const relayToken = this.credentials.getRelayToken();
    if (this.stopped || !config.enabled) return;

    this.setStatus('connecting', `Connecting to chat relay`, false);
    let socket: WebSocket;
    try {
      socket = new WebSocket(config.relayUrl.trim(), { handshakeTimeout: 8000 });
    } catch (error) {
      this.handleRelayFailure(error);
      return;
    }
    this.relay = socket;

    socket.once('open', () => {
      this.reconnectAttempt = 0;
      socket.send(JSON.stringify({ type: 'auth', token: relayToken }));
    });
    socket.on('message', (data) => this.handleRelayMessage(String(data)));
    socket.on('error', (error) => this.handleRelayFailure(error));
    socket.on('close', () => {
      if (this.relay !== socket) return;
      this.relay = undefined;
      if (!this.stopped && this.configStore.get().chatTts.enabled) this.scheduleReconnect();
    });
  }

  private handleRelayMessage(raw: string): void {
    let message: { type?: string; message?: string } | RelayChatMessage;
    try {
      message = JSON.parse(raw) as typeof message;
    } catch {
      return;
    }

    if (message.type === 'authenticated') {
      this.relayAuthenticated = true;
      this.setStatus('ready', 'Connected to chat relay', true);
      return;
    }
    if (message.type === 'error') {
      this.setStatus('error', message.message || 'Chat relay rejected the connection', false);
      this.relay?.close();
      return;
    }
    if (message.type !== 'chat' && message.type !== 'chat_message') return;

    const chat = message as RelayChatMessage;
    const config = this.configStore.get().chatTts;
    const body = cleanText(chat.text || '', config.maxCharacters);
    if (!body) return;
    const id = chat.id || createHash('sha1').update(`${chat.user}:${body}`).digest('hex');
    if (this.isDuplicate(id)) return;
    const name = cleanName(chat.displayName || chat.user || 'viewer');
    const spokenBody = prepareSpokenText(body);
    this.enqueue({ id, text: config.includeUsername ? `${name} says, ${spokenBody}` : spokenBody });
  }

  private enqueue(item: QueueItem): void {
    if (this.queue.length >= 20) this.queue.shift();
    this.queue.push(item);
    this.setStatus(this.processing ? 'speaking' : 'loading', `Queued chat message`, this.relayAuthenticated);
    void this.processQueue();
  }

  private async processQueue(): Promise<void> {
    if (this.processing) return;
    this.processing = true;
    try {
      while (this.queue.length) {
        const item = this.queue.shift()!;
        let wavPath: string | undefined;
        this.setStatus(
          'loading',
          `Generating speech with ${engineName(this.configStore.get().chatTts)}`,
          this.relayAuthenticated,
          item.text
        );
        try {
          wavPath = await this.synthesize(item);
          this.setStatus('speaking', 'Reading chat', this.relayAuthenticated, item.text);
          await playWav(wavPath);
        } finally {
          if (wavPath) await rm(wavPath, { force: true }).catch(() => undefined);
        }
      }
      this.setStatus(
        'ready',
        this.relayAuthenticated ? 'Connected to chat relay' : 'Voice test complete',
        this.relayAuthenticated
      );
    } catch (error) {
      this.setStatus('error', error instanceof Error ? error.message : 'Chat speech failed', this.relayAuthenticated);
    } finally {
      this.processing = false;
      if (this.queue.length) void this.processQueue();
    }
  }

  private async synthesize(item: QueueItem): Promise<string> {
    await this.ensureWorker();
    const worker = this.worker;
    if (!worker) throw new Error('F5-TTS worker is not running');
    const outputDir = join(app.getPath('temp'), 'voicy-chat-tts');
    await mkdir(outputDir, { recursive: true });
    const outputPath = join(outputDir, `${item.id.replace(/[^a-z0-9-]/gi, '_')}.wav`);
    const config = this.configStore.get().chatTts;
    const response = new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.workerRequests.delete(item.id);
        reject(new Error('F5-TTS synthesis timed out'));
      }, 5 * 60_000);
      this.workerRequests.set(item.id, { resolve, reject, timeout });
    });
    worker.stdin.write(
      `${JSON.stringify({
        id: item.id,
        text: item.text,
        referenceAudioPath: config.referenceAudioPath,
        referenceText: config.referenceText,
        speed: config.speed,
        speaker: config.qwenSpeaker,
        language: config.qwenLanguage,
        instruction: config.qwenInstruction,
        outputPath,
      })}\n`
    );
    try {
      return await response;
    } catch (error) {
      await rm(outputPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  private async ensureWorker(): Promise<void> {
    const config = this.configStore.get().chatTts;
    const pythonPath = resolvePythonPath(config.engine === 'f5' ? config.pythonPath : config.qwenPythonPath);
    const qwenCachePath = config.qwenCachePath.trim() || join(app.getPath('userData'), 'qwen-model-cache');
    const revisions = config.engine === 'qwen-custom' ? ['qwen-tts'] : ['f5-tts', 'f5-vocos'];
    const selectionKey = revisions.map((id) => selectedModelVersion(id)?.path ?? '').join(':');
    const workerKey = `${config.engine}:${pythonPath}:${config.engine === 'qwen-custom' ? qwenCachePath : ''}:${selectionKey}`;
    const startupTimeout = config.engine === 'qwen-custom' ? 30 * 60_000 : 60_000;
    if (this.worker && this.workerReady && this.workerKey === workerKey)
      return withDeadline(this.workerReady, startupTimeout, `${engineName(config)} worker startup timed out`);
    // Let in-flight speech finish before adopting a newly selected snapshot.
    if (this.worker && this.workerReady && this.workerRequests.size > 0) return this.workerReady;
    if (this.worker) this.stopWorker();
    this.workerReady = new Promise<void>((resolve, reject) => {
      this.resolveWorkerReady = resolve;
      this.rejectWorkerReady = reject;
    });
    const scriptName = config.engine === 'f5' ? 'f5_tts_worker.py' : 'qwen_tts_worker.py';
    const scriptPath = app.isPackaged
      ? join(process.resourcesPath, scriptName)
      : join(app.getAppPath(), 'resources', scriptName);
    if (!existsSync(pythonPath) && /[\\/]/.test(pythonPath)) {
      throw new Error(
        app.isPackaged && !isAbsolute(config.engine === 'f5' ? config.pythonPath.trim() : config.qwenPythonPath.trim())
          ? `The installed app needs a full path to the ${engineName(config)} Python executable.`
          : `${engineName(config)} Python executable was not found: ${pythonPath}`
      );
    }
    if (config.engine === 'qwen-custom') await mkdir(qwenCachePath, { recursive: true });
    const worker = spawn(pythonPath, ['-u', scriptPath], {
      windowsHide: true,
      env: {
        ...withoutCredentialEnvironment(process.env),
        ...(config.engine === 'qwen-custom' ? { HF_HOME: qwenCachePath } : {}),
        VOICY_MODEL_REPOSITORIES_FILE: modelRepositoryManifest(),
      },
    });
    this.worker = worker;
    this.workerKey = workerKey;
    createInterface({ input: worker.stdout }).on('line', (line) => {
      if (this.worker === worker) this.handleWorkerLine(line);
    });
    createInterface({ input: worker.stderr }).on('line', (line) => {
      if (this.worker === worker && /error|traceback/i.test(line))
        this.setStatus('loading', line.slice(0, 180), this.relayAuthenticated);
    });
    worker.once('error', (error) => {
      if (this.worker === worker) this.failWorker(error);
    });
    worker.once('exit', (code) => {
      if (this.worker === worker)
        this.failWorker(new Error(`${engineName(config)} worker exited with code ${code ?? 'unknown'}`));
    });
    return withDeadline(this.workerReady, startupTimeout, `${engineName(config)} worker startup timed out`);
  }

  private handleWorkerLine(line: string): void {
    if (!line.startsWith('VOICY_JSON:')) return;
    let message: WorkerMessage;
    try {
      message = JSON.parse(line.slice('VOICY_JSON:'.length)) as WorkerMessage;
    } catch {
      return;
    }
    if (message.type === 'ready') {
      this.resolveWorkerReady?.();
      return;
    }
    if (message.type === 'progress') {
      this.setStatus('loading', message.message || 'Loading speech model', this.relayAuthenticated);
      return;
    }
    if (message.type === 'fatal') {
      this.failWorker(new Error(message.error || 'F5-TTS could not start'));
      return;
    }
    if (!message.id) return;
    const request = this.workerRequests.get(message.id);
    if (!request) return;
    this.workerRequests.delete(message.id);
    clearTimeout(request.timeout);
    if (message.type === 'complete' && message.outputPath) request.resolve(message.outputPath);
    else request.reject(new Error(message.error || 'F5-TTS inference failed'));
  }

  private failWorker(error: Error): void {
    this.rejectWorkerReady?.(error);
    this.workerRequests.forEach((request) => {
      clearTimeout(request.timeout);
      request.reject(error);
    });
    this.workerRequests.clear();
    this.stopWorker();
  }

  private stopWorker(): void {
    this.rejectWorkerReady?.(new Error('Speech worker stopped'));
    this.workerRequests.forEach((request) => {
      clearTimeout(request.timeout);
      request.reject(new Error('F5-TTS worker stopped'));
    });
    this.workerRequests.clear();
    this.worker?.kill();
    this.worker = undefined;
    this.workerKey = '';
    this.workerReady = undefined;
    this.resolveWorkerReady = undefined;
    this.rejectWorkerReady = undefined;
  }

  private isDuplicate(id: string): boolean {
    const now = Date.now();
    for (const [seenId, at] of this.seenIds) if (now - at > 10 * 60_000) this.seenIds.delete(seenId);
    if (this.seenIds.has(id)) return true;
    this.seenIds.set(id, now);
    return false;
  }

  private handleRelayFailure(error: unknown): void {
    this.setStatus('error', error instanceof Error ? error.message : 'Chat relay connection failed', false);
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.relayAuthenticated = false;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.reconnectAttempt++, 5));
    this.setStatus('connecting', `Chat relay disconnected; retrying in ${Math.round(delay / 1000)}s`, false);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.connectRelay();
    }, delay);
  }

  private setStatus(state: ChatTtsStatus['state'], message: string, connected: boolean, lastMessage?: string): void {
    this.status = this.makeStatus(state, message, connected, lastMessage);
    this.windows.sendChatTtsStatus(this.status);
  }

  private makeStatus(
    state: ChatTtsStatus['state'],
    message: string,
    connected: boolean,
    lastMessage?: string
  ): ChatTtsStatus {
    return { state, message, connected, queueLength: this.queue.length, lastMessage, at: new Date().toISOString() };
  }
}

function validateConfig(config: AppConfig['chatTts'], relayToken: string | undefined): string | undefined {
  let relayUrl: URL;
  try {
    relayUrl = new URL(config.relayUrl.trim());
  } catch {
    return 'Enter a valid chat relay URL';
  }
  const localDevelopmentSocket = relayUrl.protocol === 'ws:' && isLoopbackHostname(relayUrl.hostname);
  if (relayUrl.protocol !== 'wss:' && !localDevelopmentSocket)
    return 'Chat relay URL must use wss:// (ws:// is allowed only for localhost development)';
  if (relayUrl.username || relayUrl.password) return 'Chat relay URL must not contain embedded credentials';
  if (!relayToken?.trim()) return 'Enter the shared chat relay token';
  return validateVoiceConfig(config);
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function withoutCredentialEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const safeEnvironment = { ...environment };
  for (const key of Object.keys(safeEnvironment)) {
    if (/(?:^|_)(?:API_KEY|TOKEN|SECRET|PASSWORD|AUTH|AUTHORIZATION)(?:_|$)/i.test(key)) delete safeEnvironment[key];
  }
  return safeEnvironment;
}

export function validateVoiceConfig(config: AppConfig['chatTts']): string | undefined {
  if (config.engine === 'qwen-custom') {
    if (!config.qwenPythonPath.trim()) return 'Choose a Python environment with qwen-tts installed';
    if (config.qwenCachePath.trim() && !isAbsolute(config.qwenCachePath.trim()))
      return 'Choose a full path for the Qwen model cache folder';
    if (!QWEN_CUSTOM_VOICE_SPEAKERS.some((speaker) => speaker === config.qwenSpeaker))
      return 'Choose a supported Qwen speaker';
    if (!QWEN_TTS_LANGUAGES.some((language) => language === config.qwenLanguage))
      return 'Choose a supported Qwen language';
    return undefined;
  }
  if (!config.referenceAudioPath.trim()) return 'Choose an F5-TTS reference audio file';
  if (!config.referenceText.trim()) return 'Enter the exact transcript of the reference audio';
  return undefined;
}

function engineName(config: AppConfig['chatTts']): string {
  return config.engine === 'qwen-custom' ? 'Qwen3-TTS CustomVoice' : 'F5-TTS';
}

function cleanText(value: string, maxCharacters: number): string {
  return value
    .replace(/https?:\/\/\S+/gi, ' link ')
    .replace(/\bwww\.\S+/gi, ' link ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, Math.max(20, maxCharacters));
}

function prepareSpokenText(value: string): string {
  if (/[.!?…。！？]["')\]]?$/.test(value)) return value;
  return /^[\p{L}\p{N}]{1,4}$/u.test(value) ? `${value}!` : `${value}.`;
}

function cleanName(value: string): string {
  return (
    value
      .replace(/[_-]+/g, ' ')
      .replace(/[^\p{L}\p{N} ]/gu, '')
      .trim()
      .slice(0, 40) || 'viewer'
  );
}

function playWav(path: string): Promise<void> {
  const command =
    '$player = New-Object System.Media.SoundPlayer($env:VOICY_WAV_PATH); $player.Load(); $player.PlaySync()';
  return new ProcessRunner()
    .run({
      command: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-Command', command],
      category: 'chat TTS playback',
      timeoutMs: 10 * 60_000,
      env: { ...process.env, VOICY_WAV_PATH: path },
    })
    .then(() => undefined);
}

function resolvePythonPath(configuredPath: string): string {
  const value = configuredPath.trim();
  if (!value) return 'python';
  if (isAbsolute(value) || !/[\\/]/.test(value)) return value;
  return app.isPackaged ? value : join(app.getAppPath(), value);
}

function withDeadline<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error) => {
        clearTimeout(timeout);
        reject(error);
      }
    );
  });
}
