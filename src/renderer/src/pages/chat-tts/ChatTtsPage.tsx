import type { JSX } from 'react';
import { Download, Headphones, Play, RefreshCw, Save, Trash2, Volume2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  AppConfig,
  ChatTtsCredentialsStatus,
  ChatTtsStatus,
  DictationState,
  VoiceVariant,
} from '../../../../shared/types';
import { QWEN_CUSTOM_VOICE_SPEAKERS, QWEN_TTS_LANGUAGES } from '../../../../shared/qwenTts';

export function ChatTtsPage(): JSX.Element {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [credentials, setCredentials] = useState<ChatTtsCredentialsStatus | null>(null);
  const [relayToken, setRelayToken] = useState('');
  const [state, setState] = useState<DictationState>({ status: 'idle' });
  const [status, setStatus] = useState<ChatTtsStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [testText, setTestText] = useState('Chat read aloud is working.');
  const [exportedPath, setExportedPath] = useState('');
  const [voices, setVoices] = useState<VoiceVariant[]>([]);
  const [selectedVoiceId, setSelectedVoiceId] = useState('');
  const [voiceName, setVoiceName] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [transcribing, setTranscribing] = useState(false);
  const [referenceAudioUrl, setReferenceAudioUrl] = useState('');

  useEffect(() => {
    void window.voicy
      .getConfig()
      .then(async (savedConfig) => {
        setConfig(savedConfig);
        setVoiceName(fileStem(savedConfig.chatTts.referenceAudioPath));
        try {
          const savedVoices = await window.voicy.listVoiceVariants();
          setVoices(savedVoices);
          const selected = savedVoices.find((voice) => voice.audioPath === savedConfig.chatTts.referenceAudioPath);
          setSelectedVoiceId(selected?.id ?? '');
          if (selected) setVoiceName(selected.name);
        } catch (error) {
          setVoiceNotice(errorMessage(error));
        }
      })
      .catch((error: unknown) => setVoiceNotice(errorMessage(error)));
    void window.voicy.getChatTtsCredentialsStatus().then(setCredentials);
    void window.voicy.getChatTtsStatus().then(setStatus);
    const offState = window.voicy.onDictationState(setState);
    const offStatus = window.voicy.onChatTtsStatus(setStatus);
    return () => {
      offState();
      offStatus();
    };
  }, []);

  useEffect(() => {
    const path = config?.chatTts.referenceAudioPath;
    if (!path) {
      setReferenceAudioUrl('');
      return;
    }
    let cancelled = false;
    void window.voicy
      .getMediaUrl(path)
      .then((url) => {
        if (!cancelled) setReferenceAudioUrl(url);
      })
      .catch(() => {
        if (!cancelled) setReferenceAudioUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [config?.chatTts.referenceAudioPath]);

  if (!config) {
    return <main className="settings-shell"></main>;
  }

  const update = (patch: Partial<AppConfig['chatTts']>): void => {
    setConfig((current) => (current ? { ...current, chatTts: { ...current.chatTts, ...patch } } : current));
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
    if (!path) return;
    update({ referenceAudioPath: path, referenceText: '' });
    setSelectedVoiceId('');
    setVoiceName(fileStem(path));
    setVoiceNotice('Transcribing recording with whisper.cpp…');
    setTranscribing(true);
    try {
      const transcript = await window.voicy.transcribeVoiceReference(path);
      setConfig((current) =>
        current && current.chatTts.referenceAudioPath === path
          ? { ...current, chatTts: { ...current.chatTts, referenceText: transcript } }
          : current
      );
      setVoiceNotice('Review the transcript, correct any missing words, then save the voice.');
    } catch (error) {
      setVoiceNotice(`${errorMessage(error)}. You can enter the transcript by hand.`);
    } finally {
      setTranscribing(false);
    }
  };

  const saveVoice = async (): Promise<void> => {
    setBusy(true);
    setVoiceNotice('');
    try {
      const result = await window.voicy.saveVoiceVariant({
        id: selectedVoiceId || undefined,
        name: voiceName,
        audioPath: config.chatTts.referenceAudioPath,
        referenceText: config.chatTts.referenceText,
        speed: config.chatTts.speed,
      });
      setVoices(await window.voicy.listVoiceVariants());
      setSelectedVoiceId(result.voice.id);
      setConfig((current) =>
        current
          ? {
              ...current,
              chatTts: {
                ...current.chatTts,
                referenceAudioPath: result.voice.audioPath,
                referenceText: result.voice.referenceText,
                speed: result.voice.speed,
              },
            }
          : current
      );
      setVoiceNotice(`Saved “${result.voice.name}” and made it the active voice.`);
    } catch (error) {
      setVoiceNotice(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const loadVoice = async (id: string): Promise<void> => {
    if (!id) {
      setBusy(true);
      try {
        await window.voicy.patchConfig({ key: 'chatTts', value: { referenceAudioPath: '', referenceText: '' } });
        setSelectedVoiceId('');
        setVoiceName('');
        update({ referenceAudioPath: '', referenceText: '' });
        setVoiceNotice('Choose a recording to create a new voice.');
      } catch (error) {
        setVoiceNotice(errorMessage(error));
      } finally {
        setBusy(false);
      }
      return;
    }
    const voice = voices.find((item) => item.id === id);
    if (!voice) return;
    setBusy(true);
    try {
      await window.voicy.loadVoiceVariant(id);
      setConfig((current) =>
        current
          ? {
              ...current,
              chatTts: {
                ...current.chatTts,
                referenceAudioPath: voice.audioPath,
                referenceText: voice.referenceText,
                speed: voice.speed,
              },
            }
          : current
      );
      setSelectedVoiceId(id);
      setVoiceName(voice.name);
      setVoiceNotice(`Loaded “${voice.name}” as the active voice.`);
    } catch (error) {
      setVoiceNotice(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const deleteVoice = async (): Promise<void> => {
    if (!selectedVoiceId || !window.confirm(`Delete saved voice “${voiceName}”?`)) return;
    setBusy(true);
    try {
      await window.voicy.deleteVoiceVariant(selectedVoiceId);
      setVoices(await window.voicy.listVoiceVariants());
      setSelectedVoiceId('');
      setVoiceName('');
      update({ referenceAudioPath: '', referenceText: '' });
      setVoiceNotice('Saved voice deleted.');
    } catch (error) {
      setVoiceNotice(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const choosePython = async (): Promise<void> => {
    const path = await window.voicy.pickPythonExecutable();
    if (path) update({ pythonPath: path });
  };

  const chooseQwenPython = async (): Promise<void> => {
    const path = await window.voicy.pickPythonExecutable();
    if (path) update({ qwenPythonPath: path });
  };

  const chooseQwenCache = async (): Promise<void> => {
    const path = await window.voicy.pickQwenCacheFolder();
    if (path) update({ qwenCachePath: path });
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
      <header className="settings-header">
        <div>
          <h1>Chat TTS</h1>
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
        </div>
      </section>

      <section className="panel feature-panel">
        <div className="panel-title">
          <Volume2 size={18} />
          <h2>Speech voice</h2>
        </div>
        <label>
          TTS model
          <select
            value={config.chatTts.engine}
            disabled={busy || transcribing}
            onChange={(event) => update({ engine: event.target.value as AppConfig['chatTts']['engine'] })}
          >
            <option value="f5">F5-TTS v1 Base — saved reference voices</option>
            <option value="qwen-custom">Qwen3-TTS 1.7B CustomVoice — built-in speakers</option>
          </select>
        </label>
        {config.chatTts.engine === 'f5' ? (
          <>
            <label>
              F5-TTS Python executable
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
            <div className="feature-connect-grid">
              <label>
                Saved voices
                <select
                  value={selectedVoiceId}
                  disabled={busy || transcribing}
                  onChange={(event) => void loadVoice(event.target.value)}
                >
                  <option value="">New / unsaved voice</option>
                  {voices.map((voice) => (
                    <option key={voice.id} value={voice.id}>
                      {voice.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Voice name
                <input
                  value={voiceName}
                  onChange={(event) => setVoiceName(event.target.value)}
                  placeholder="Name this voice"
                  maxLength={100}
                />
              </label>
              <label>
                Reference audio
                <div className="input-with-button">
                  <input
                    readOnly
                    value={config.chatTts.referenceAudioPath}
                    placeholder="Choose a clean 5–12 second recording"
                  />
                  <button
                    className="secondary-button compact-button"
                    type="button"
                    disabled={busy || transcribing}
                    onClick={() => void chooseReference()}
                  >
                    Choose
                  </button>
                </div>
              </label>
              <label className="voice-transcript-field">
                Exact reference transcript
                <textarea
                  value={config.chatTts.referenceText}
                  onChange={(event) => update({ referenceText: event.target.value })}
                  rows={3}
                  disabled={transcribing}
                />
              </label>
              {referenceAudioUrl ? (
                <div className="voice-reference-preview">
                  <span>Listen to the reference before confirming its words</span>
                  <audio controls src={referenceAudioUrl} />
                </div>
              ) : null}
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
            <div className="button-row">
              <button
                className="primary-button"
                type="button"
                disabled={
                  busy ||
                  transcribing ||
                  !voiceName.trim() ||
                  !config.chatTts.referenceAudioPath ||
                  !config.chatTts.referenceText.trim()
                }
                onClick={() => void saveVoice()}
              >
                <Save size={17} />
                <span>{selectedVoiceId ? 'Update saved voice' : 'Save voice to list'}</span>
              </button>
              <button
                className="secondary-button"
                type="button"
                disabled={busy || transcribing || !selectedVoiceId}
                onClick={() => void deleteVoice()}
              >
                <Trash2 size={17} />
                <span>Delete saved voice</span>
              </button>
            </div>
            {voiceNotice ? (
              <div className="feature-note" role="status">
                <span>{voiceNotice}</span>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="feature-note qwen-model-note">
              <span>
                CustomVoice has nine built-in speakers. It does not use uploaded reference recordings or the F5 saved
                voice list. The first voice test downloads about 4.5 GB to your chosen cache folder.
              </span>
            </div>
            <div className="feature-connect-grid">
              <label className="voice-transcript-field">
                Qwen Python executable
                <div className="input-with-button">
                  <input
                    value={config.chatTts.qwenPythonPath}
                    onChange={(event) => update({ qwenPythonPath: event.target.value })}
                    placeholder="Choose python.exe from an environment with qwen-tts"
                  />
                  <button
                    className="secondary-button compact-button"
                    type="button"
                    onClick={() => void chooseQwenPython()}
                  >
                    Choose
                  </button>
                </div>
              </label>
              <label className="voice-transcript-field">
                Model cache folder
                <div className="input-with-button">
                  <input
                    value={config.chatTts.qwenCachePath}
                    onChange={(event) => update({ qwenCachePath: event.target.value })}
                    placeholder="Default: Voicy app data on C:"
                  />
                  <button
                    className="secondary-button compact-button"
                    type="button"
                    onClick={() => void chooseQwenCache()}
                  >
                    Choose
                  </button>
                </div>
              </label>
              <label>
                Speaker
                <select
                  value={config.chatTts.qwenSpeaker}
                  onChange={(event) => update({ qwenSpeaker: event.target.value })}
                >
                  {QWEN_CUSTOM_VOICE_SPEAKERS.map((speaker) => (
                    <option key={speaker} value={speaker}>
                      {speaker}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Language
                <select
                  value={config.chatTts.qwenLanguage}
                  onChange={(event) => update({ qwenLanguage: event.target.value })}
                >
                  {QWEN_TTS_LANGUAGES.map((language) => (
                    <option key={language} value={language}>
                      {language}
                    </option>
                  ))}
                </select>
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
              <label className="voice-transcript-field">
                Optional style instruction
                <textarea
                  value={config.chatTts.qwenInstruction}
                  onChange={(event) => update({ qwenInstruction: event.target.value })}
                  placeholder="For example: Speak warmly and clearly."
                  rows={2}
                />
              </label>
            </div>
          </>
        )}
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
          <button className="primary-button" type="button" disabled={busy || transcribing} onClick={() => void save()}>
            <Save size={17} />
            <span>Save and connect</span>
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={busy || transcribing || !testText.trim()}
            onClick={() => void testVoice()}
          >
            <Play size={17} />
            <span>Test {config.chatTts.engine === 'qwen-custom' ? 'Qwen3-TTS' : 'F5-TTS'} voice</span>
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={busy || transcribing || !testText.trim()}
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

function fileStem(path: string): string {
  if (!path) return '';
  const name = path.split(/[\\/]/).pop() ?? '';
  return name.replace(/\.[^.]+$/, '').slice(0, 100);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Voice operation failed';
}
