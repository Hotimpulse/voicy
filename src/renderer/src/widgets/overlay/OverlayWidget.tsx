import type { JSX } from 'react';
import { Mic, MicOff } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DictationControls, DictationState, RecordingCommand } from '../../../../shared/types';
import { WavRecorder } from '../../shared/lib/wavRecorder';

export function OverlayWidget(): JSX.Element {
  const recorder = useMemo(() => new WavRecorder(), []);
  const dragged = useRef(false);
  const endDrag = useRef<(() => void) | null>(null);
  const [state, setState] = useState<DictationState>({ status: 'idle' });
  const [{ muted, activationMode }, setControls] = useState<DictationControls>({
    muted: false,
    activationMode: 'toggle',
  });

  useEffect(() => () => endDrag.current?.(), []);

  useEffect(() => {
    let receivedState = false;
    const offState = window.voicy.onDictationState((next) => {
      receivedState = true;
      setState(next);
    });
    let receivedControls = false;
    const offControls = window.voicy.onDictationControls((next) => {
      receivedControls = true;
      setControls(next);
    });
    window.voicy.getConfig().then((next) => {
      if (!receivedControls) setControls({ muted: next.audio.muted, activationMode: next.activationMode });
    });
    window.voicy.getDictationState().then((next) => {
      if (!receivedState) setState(next);
    });
    return () => {
      receivedControls = true;
      offControls();
      offState();
    };
  }, []);

  useEffect(() => {
    let commandChain = Promise.resolve();

    const handleCommand = async (command: RecordingCommand): Promise<void> => {
      if (command.action === 'start') {
        const nextConfig = await window.voicy.getConfig();
        if (nextConfig.audio.muted) {
          await window.voicy.finishRecordingWithoutAudio(command.sessionId);
          return;
        }
        await recorder.start(
          nextConfig.audio.deviceId,
          nextConfig.audio.captureDesktop,
          undefined,
          (samples, sampleRate) => {
            return window.voicy.pushDictationAudio({
              audio: samples.buffer.slice(samples.byteOffset, samples.byteOffset + samples.byteLength) as ArrayBuffer,
              sampleRate,
              sessionId: command.sessionId,
            });
          }
        );
      } else {
        await recorder.stop();
        await window.voicy.transcribeAudio({ sessionId: command.sessionId });
      }
    };

    return window.voicy.onRecordingCommand((command) => {
      commandChain = commandChain
        .then(() => handleCommand(command))
        .catch(async (error: unknown) => {
          await recorder.stop().catch(() => undefined);
          const message = error instanceof Error ? error.message : 'Audio recording failed';
          await window.voicy.reportRecordingError(message, command.sessionId);
        });
    });
  }, [recorder]);

  const toggleRecording = (): void => {
    if (state.status === 'recording') void window.voicy.stopDictation();
    else if (state.status === 'processing') void window.voicy.toggleDictation();
    else if (!muted) void window.voicy.startDictation();
  };

  const holdStart = (): void => {
    if (!muted && activationMode === 'pushToTalk') void window.voicy.startDictation();
  };

  const holdStop = (): void => {
    if (activationMode === 'pushToTalk') void window.voicy.stopDictation();
  };

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    endDrag.current?.();
    dragged.current = false;
    const target = (event.target as Element).closest('button') ?? event.currentTarget;
    // Capture on the button when it was pressed, so a stationary click still reaches it.
    target.setPointerCapture(event.pointerId);
    const originX = event.screenX;
    const originY = event.screenY;
    let lastX = event.screenX;
    let lastY = event.screenY;

    const move = (moveEvent: PointerEvent): void => {
      if (moveEvent.pointerId !== event.pointerId) return;
      if (!dragged.current && Math.hypot(moveEvent.screenX - originX, moveEvent.screenY - originY) < 4) return;
      dragged.current = true;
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
      if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId);
      endDrag.current = null;
    };

    endDrag.current = stop;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  return (
    <div
      className={`voicy-island ${state.status} ${muted ? 'muted' : ''}`}
      title={state.status === 'error' ? state.message : undefined}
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
        onClick={(event) => {
          if (dragged.current && event.detail !== 0) {
            dragged.current = false;
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          if (activationMode !== 'pushToTalk') toggleRecording();
        }}
        onMouseDown={(event) => {
          if (event.button === 0) holdStart();
        }}
        onMouseUp={(event) => {
          if (event.button === 0) holdStop();
        }}
      >
        {muted ? <MicOff size={22} strokeWidth={2.3} /> : <Mic size={22} strokeWidth={2.3} />}
      </button>
    </div>
  );
}
