import { Mic, MicOff } from 'lucide-react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AppConfig, DictationState, RecordingCommand } from '../../../../shared/types';
import { WavRecorder } from '../../shared/lib/wavRecorder';

export function OverlayWidget(): JSX.Element {
  const recorder = useMemo(() => new WavRecorder(), []);
  const config = useRef<AppConfig | null>(null);
  const [state, setState] = useState<DictationState>({ status: 'idle' });
  const [muted, setMuted] = useState(false);
  const [level, setLevel] = useState(0);

  useEffect(() => {
    let receivedState = false;
    const offState = window.voicy.onDictationState((next) => {
      receivedState = true;
      setState(next);
    });
    window.voicy.getConfig().then((next) => {
      config.current = next;
      setMuted(next.audio.muted);
    });
    window.voicy.getDictationState().then((next) => {
      if (!receivedState) setState(next);
    });
    return offState;
  }, []);

  useEffect(() => {
    let commandChain = Promise.resolve();

    const handleCommand = async (command: RecordingCommand): Promise<void> => {
      if (command.action === 'start') {
        const nextConfig = await window.voicy.getConfig();
        config.current = nextConfig;
        setMuted(nextConfig.audio.muted);
        if (nextConfig.audio.muted) {
          await window.voicy.finishRecordingWithoutAudio(command.sessionId);
          return;
        }
        await recorder.start(
          nextConfig.audio.deviceId,
          nextConfig.audio.captureDesktop,
          setLevel,
          (samples, sampleRate) => {
            window.voicy.pushDictationAudio({
              audio: samples.buffer.slice(samples.byteOffset, samples.byteOffset + samples.byteLength) as ArrayBuffer,
              sampleRate,
              sessionId: command.sessionId,
            });
          }
        );
      } else {
        setLevel(0);
        const audio = await recorder.stop();
        if (audio.byteLength > 44) {
          await window.voicy.transcribeAudio({ audio, mimeType: 'audio/wav', sessionId: command.sessionId });
        } else {
          await window.voicy.finishRecordingWithoutAudio(command.sessionId);
        }
      }
    };

    return window.voicy.onRecordingCommand((command) => {
      commandChain = commandChain
        .then(() => handleCommand(command))
        .catch(async (error: unknown) => {
          setLevel(0);
          await recorder.stop().catch(() => undefined);
          const message = error instanceof Error ? error.message : 'Audio recording failed';
          await window.voicy.reportRecordingError(message, command.sessionId);
        });
    });
  }, [recorder]);

  const toggleRecording = (): void => {
    if (muted) return;
    if (state.status === 'recording') void window.voicy.stopDictation();
    else if (state.status === 'processing') void window.voicy.toggleDictation();
    else void window.voicy.startDictation();
  };

  const toggleMute = async (): Promise<void> => {
    const nextConfig = await window.voicy.getConfig();
    const nextMuted = !nextConfig.audio.muted;
    config.current = await window.voicy.patchConfig({ key: 'audio', value: { muted: nextMuted } });
    setMuted(nextMuted);
    if (nextMuted && state.status === 'recording') {
      await window.voicy.stopDictation();
    }
  };

  const holdStart = (): void => {
    if (!muted && config.current?.activationMode === 'pushToTalk') void window.voicy.startDictation();
  };

  const holdStop = (): void => {
    if (config.current?.activationMode === 'pushToTalk') void window.voicy.stopDictation();
  };

  const waveLevel = state.status === 'recording' ? Math.max(level, 0.18) : state.status === 'processing' ? 0.55 : 0;
  const liveWords = getRollingWords(state.partialText);

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if ((event.target as HTMLElement).closest('button')) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    let lastX = event.screenX;
    let lastY = event.screenY;

    const move = (moveEvent: PointerEvent): void => {
      const deltaX = moveEvent.screenX - lastX;
      const deltaY = moveEvent.screenY - lastY;
      lastX = moveEvent.screenX;
      lastY = moveEvent.screenY;
      if (deltaX || deltaY) void window.voicy.moveOverlayBy(deltaX, deltaY);
    };
    const stop = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  return (
    <div
      className={`voicy-island ${state.status} ${muted ? 'muted' : ''}`}
      title={state.message ?? 'Voicy'}
      onPointerDown={beginDrag}
      onContextMenu={(event) => {
        event.preventDefault();
        void window.voicy.showAppMenu();
      }}
    >
      <button
        className="island-action mic-action"
        aria-label={
          state.status === 'recording'
            ? 'Stop dictation'
            : state.status === 'processing'
              ? 'Cancel transcription'
              : 'Start dictation'
        }
        type="button"
        onClick={toggleRecording}
        onMouseDown={holdStart}
        onMouseUp={holdStop}
      >
        {muted ? <MicOff size={22} strokeWidth={2.3} /> : <Mic size={22} strokeWidth={2.3} />}
      </button>

      <div className="sound-bars" aria-hidden="true">
        {[0.58, 0.82, 1, 0.74, 0.5].map((weight, index) => (
          <span key={index} style={{ '--bar-level': Math.max(0.12, waveLevel * weight) } as CSSProperties} />
        ))}
      </div>

      {state.status === 'recording' || state.status === 'processing' ? (
        <div className="live-transcript" aria-live="polite">
          <span>
            {state.liveStatus === 'fallback'
              ? 'Final pass'
              : state.liveStatus === 'warming'
                ? 'Warming live model'
                : state.status === 'processing'
                  ? 'Refining'
                  : 'Live'}
          </span>
          <div className="live-words" aria-label={state.partialText || state.message || 'Listening'}>
            {liveWords.length ? (
              liveWords.map((word, index) => (
                <span className="live-word" key={`${index}-${word}`}>
                  {word}
                </span>
              ))
            ) : (
              <span className="live-placeholder">{state.message || 'Listening…'}</span>
            )}
          </div>
          {state.liveLatencyMs ? <small>{state.liveLatencyMs} ms</small> : null}
        </div>
      ) : null}

      <button
        className="island-action mute-action"
        aria-label={muted ? 'Unmute Voicy microphone' : 'Mute Voicy microphone'}
        type="button"
        onClick={() => void toggleMute()}
      >
        {muted ? <MicOff size={18} strokeWidth={2.4} /> : <Mic size={18} strokeWidth={2.4} />}
      </button>
    </div>
  );
}

function getRollingWords(text: string | undefined, limit = 7): string[] {
  if (!text?.trim()) return [];
  return text.trim().split(/\s+/).slice(-limit);
}
