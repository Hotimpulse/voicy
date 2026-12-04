import type { JSX } from 'react';
import { Camera, Check, KeyRound, LoaderCircle, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ThumbnailLayer, ThumbnailImageModel } from '../../../../../shared/types';
import { thumbnailImageModels } from '../../../../../shared/imageModels';
import { readImageFile } from '../lib/imageTools';
import styles from './FaceStudio.module.scss';

interface FaceStudioProps {
  hasApiKey: boolean;
  model: ThumbnailImageModel;
  onModelChange: (model: ThumbnailImageModel) => void;
  onClose: () => void;
  onSaveKey: (key: string) => Promise<void>;
  onGenerated: (layers: ThumbnailLayer[]) => void;
}

export function FaceStudio({
  hasApiKey,
  model,
  onModelChange,
  onClose,
  onSaveKey,
  onGenerated,
}: FaceStudioProps): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const [apiKey, setApiKey] = useState('');
  const [reference, setReference] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    model !== 'gpt-image-2'
      ? 'Local generation uses the shared ComfyUI engine.'
      : hasApiKey
        ? 'Secure key saved on this device.'
        : 'Add your own OpenAI API key to generate variations.'
  );
  const saveKey = async (): Promise<void> => {
    try {
      await onSaveKey(apiKey);
      setApiKey('');
      setMessage('Key saved with your desktop credential vault.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save key.');
    }
  };
  const generate = async (): Promise<void> => {
    if (!reference) return setMessage('Upload a clear, front-facing face photo first.');
    setBusy(true);
    setMessage('Creating six upper-body reactions. Local generation may take several minutes per image.');
    try {
      const layers = await window.voicy.generateThumbnailFaces(reference, model);
      onGenerated(layers);
      setMessage('Six reactions are ready. Pick one from your Layers list.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Face generation failed.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog
      ref={dialog}
      className={styles.imageDialog}
      aria-label="Face studio"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
    >
      <section className={styles.modal}>
        <header>
          <div>
            <span className={styles.eyebrow}>Face studio</span>
            <h2>Generate reactions</h2>
          </div>
          <button type="button" onClick={onClose} title="Close" disabled={busy}>
            <X size={18} />
          </button>
        </header>
        <p>
          Upload one clear photo. The generated upper-body reactions remain in your local project until you choose to
          delete them.
        </p>
        <label className={styles.modelField}>
          Image model
          <select
            aria-label="Image model"
            value={model}
            disabled={busy}
            onChange={(event) => onModelChange(event.target.value as ThumbnailImageModel)}
          >
            {thumbnailImageModels.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
        {model !== 'gpt-image-2' && (
          <p>Uses local ComfyUI. Start ComfyUI in Home Automation’s Services before generating.</p>
        )}
        <label className={styles.dropzone}>
          {reference ? <img src={reference} alt="Uploaded reference" /> : <Camera size={30} />}
          <span>{reference ? 'Change reference photo' : 'Upload your face photo'}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file)
                void readImageFile(file)
                  .then(setReference)
                  .catch((error: Error) => setMessage(error.message));
            }}
          />
        </label>
        {model === 'gpt-image-2' && (
          <div className={styles.keyRow}>
            <KeyRound size={17} />
            <input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={hasApiKey ? '••••••••••••••••' : 'OpenAI API key'}
              autoComplete="off"
            />
            <button type="button" onClick={() => void saveKey()} disabled={!apiKey}>
              Save key
            </button>
          </div>
        )}
        <div className={styles.status} role="status" aria-live="polite">
          {hasApiKey && <Check size={15} />}
          <span>{message}</span>
        </div>
        <button
          className={styles.generate}
          type="button"
          onClick={() => void generate()}
          disabled={busy || !reference || (model === 'gpt-image-2' && !hasApiKey)}
        >
          {busy ? <LoaderCircle className={styles.spin} size={18} /> : <Sparkles size={18} />}{' '}
          {busy ? 'Generating your reactions' : 'Generate 6 reactions'}
        </button>
      </section>
    </dialog>
  );
}
