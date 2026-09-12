import { Download, Headphones, Play, RefreshCw, Save, Volume2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AppConfig, ChatTtsCredentialsStatus, ChatTtsStatus, DictationState } from '../../../../shared/types';
import { AppTopBar } from '../../widgets/app/AppTopBar';

export function ChatTtsPage(): JSX.Element {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [credentials, setCredentials] = useState<ChatTtsCredentialsStatus | null>(null);
  const [relayToken, setRelayToken] = useState('');
  const [state, setState] = useState<DictationState>({ status: 'idle' });
  const [status, setStatus] = useState<ChatTtsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [testText, setTestText] = useState('Chat read aloud is working.');
  const [exportedPath, setExportedPath] = useState('');

  useEffect(() => {
    void window.voicy.getConfig().then(setConfig);
    void window.voicy.getChatTtsCredentialsStatus().then(setCredentials);
    void window.voicy.getChatTtsStatus().then(setStatus);
    const offState = window.voicy.onDictationState(setState);
    const offStatus = window.voicy.onChatTtsStatus(setStatus);
    return () => {
      offState();
      offStatus();
    };
  }, []);

  if (!config) {
    return (
      <main className="settings-shell">
        <AppTopBar activeView="chat-tts" state={state} />
      </main>
    );
  }

  const update = (patch: Partial<AppConfig['chatTts']>): void => {
    setConfig({ ...config, chatTts: { ...config.chatTts, ...patch } });
  };

  const persistSettings = async (): Promise<AppConfig> => {
    if (relayToken.trim()) {
      setCredentials(await window.voicy.saveChatTtsRelayToken(relayToken));
      setRelayToken('');
    }
    return window.voicy.patchConfig({ key: 'chatTts', value: config.chatTts });
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    try {
      setConfig(await persistSettings());
    } finally {
      setBusy(false);
    }
  };

  const clearRelayToken = async (): Promise<void> => {
    setBusy(true);
    try {
      setCredentials(await window.voicy.saveChatTtsRelayToken(''));
    } finally {
      setBusy(false);
    }
  };

  const chooseReference = async (): Promise<void> => {
    const path = await window.voicy.pickVoiceReference();
    if (path) update({ referenceAudioPath: path });
  };

  const choosePython = async (): Promise<void> => {
    const path = await window.voicy.pickPythonExecutable();
    if (path) update({ pythonPath: path });
  };

  const testVoice = async (): Promise<void> => {
    setBusy(true);
    try {
      setConfig(await persistSettings());
      setStatus(await window.voicy.testChatTtsVoice(testText));
    } catch (error) {
      setStatus({
        state: 'error',
        message: error instanceof Error ? error.message : 'Voice test failed',
        connected: false,
        queueLength: 0,
        at: new Date().toISOString(),
      });
    } finally {
      setBusy(false);
    }
  };

  const exportVoice = async (): Promise<void> => {
    setBusy(true);
    try {
      setConfig(await persistSettings());
      setExportedPath(await window.voicy.exportChatTtsVoice(testText));
    } catch (error) {
      setStatus({
        state: 'error',
        message: error instanceof Error ? error.message : 'WAV export failed',
        connected: false,
        queueLength: 0,
        at: new Date().toISOString(),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="settings-shell">
      <AppTopBar activeView="chat-tts" state={state} />
      <header className="settings-header">
        <div>
          <div className="eyebrow">Chat relay + F5-TTS</div>
          <h1>Read live chat aloud locally.</h1>
        </div>
      </header>

      <section className="panel feature-panel first-feature-panel">
        <div className="panel-title">
          <Headphones size={18} />
          <h2>Chat relay</h2>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={config.chatTts.enabled}
            onChange={(event) => update({ enabled: event.target.checked })}
          />
          <span>Enable chat read-aloud</span>
          <Volume2 size={17} />
        </label>
        <div className="feature-connect-grid">
          <label>
            Chat relay URL
            <input
              value={config.chatTts.relayUrl}
              onChange={(event) => update({ relayUrl: event.target.value })}
              placeholder="wss://bot.example.com/chat-relay"
            />
          </label>
          <label>
            Shared relay token
            <div className="input-with-button">
              <input
                type="password"
                value={relayToken}
                onChange={(event) => setRelayToken(event.target.value)}
                placeholder={credentials?.hasRelayToken ? 'Saved — enter to replace' : 'Enter shared token'}
                autoComplete="new-password"
              />
              {credentials?.hasRelayToken ? (
                <button
                  className="secondary-button compact-button"
                  type="button"
                  onClick={() => void clearRelayToken()}
                  disabled={busy}
                >
                  Clear
                </button>
              ) : null}
            </div>
          </label>
          <label>
            Python executable
            <div className="input-with-button">
              <input
                value={config.chatTts.pythonPath}
                onChange={(event) => update({ pythonPath: event.target.value })}
                placeholder="C:\\path\\to\\python.exe"
              />
              <button className="secondary-button compact-button" type="button" onClick={() => void choosePython()}>
                Choose
              </button>
            </div>
          </label>
        </div>
      </section>

      <section className="panel feature-panel">
        <div className="panel-title">
          <Volume2 size={18} />
          <h2>F5-TTS voice</h2>
        </div>
        <div className="feature-connect-grid">
          <label>
            Reference audio
            <div className="input-with-button">
              <input
                readOnly
                value={config.chatTts.referenceAudioPath}
                placeholder="Choose a clean 5–12 second recording"
              />
              <button className="secondary-button compact-button" type="button" onClick={() => void chooseReference()}>
                Choose
              </button>
            </div>
          </label>
          <label>
            Exact reference transcript
            <textarea
              value={config.chatTts.referenceText}
              onChange={(event) => update({ referenceText: event.target.value })}
              rows={3}
            />
          </label>
          <label>
            Voice speed ({config.chatTts.speed.toFixed(2)}×)
            <input
              type="range"
              min={0.75}
              max={1.5}
              step={0.05}
              value={config.chatTts.speed}
              onChange={(event) => update({ speed: Number(event.target.value) })}
            />
          </label>
          <label>
            Maximum message characters
            <input
              type="number"
              min={20}
              max={500}
              value={config.chatTts.maxCharacters}
              onChange={(event) => update({ maxCharacters: Number(event.target.value) || 280 })}
            />
          </label>
        </div>
        <label className="check-row">
          <input
            type="checkbox"
            checked={config.chatTts.includeUsername}
            onChange={(event) => update({ includeUsername: event.target.checked })}
          />
          <span>Say the chatter's name before each message</span>
        </label>
        <label>
          Voice test text
          <input
            value={testText}
            onChange={(event) => {
              setTestText(event.target.value);
              setExportedPath('');
            }}
          />
        </label>
        <div className="button-row">
          <button className="primary-button" type="button" disabled={busy} onClick={() => void save()}>
            <Save size={17} />
            <span>Save and connect</span>
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={busy || !testText.trim()}
            onClick={() => void testVoice()}
          >
            <Play size={17} />
            <span>Test F5-TTS voice</span>
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={busy || !testText.trim()}
            onClick={() => void exportVoice()}
          >
            <Download size={17} />
            <span>Export WAV</span>
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={busy}
            onClick={() => void window.voicy.reconnectChatTts()}
          >
            <RefreshCw size={17} />
            <span>Reconnect</span>
          </button>
        </div>
        <div className={`feature-status ${status?.connected ? 'connected' : ''}`}>
          <span>{status?.message ?? 'Chat TTS status unavailable'}</span>
          {status?.queueLength ? <strong>{status.queueLength} queued</strong> : null}
        </div>
        {status?.lastMessage ? (
          <div className="feature-note">
            <span>{status.lastMessage}</span>
          </div>
        ) : null}
        {exportedPath ? (
          <div className="feature-note">
            <span>Saved WAV: {exportedPath}</span>
            <button
              className="secondary-button compact-button"
              type="button"
              onClick={() => void window.voicy.showInFolder(exportedPath)}
            >
              <Download size={17} />
              <span>Show in folder</span>
            </button>
          </div>
        ) : null}
      </section>
    </main>
  );
}
