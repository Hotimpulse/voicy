import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Sparkles, X } from 'lucide-react';
import type { ThumbnailImageModel, ThumbnailLayer } from '../../../../../shared/types';
import { thumbnailImageModels } from '../../../../../shared/imageModels';
import styles from './FaceStudio.module.scss';

type LocalModel = Exclude<ThumbnailImageModel, 'gpt-image-2'>;
export function ImageStudio({
  model,
  onModelChange,
  onClose,
  onGenerated,
}: {
  model: LocalModel;
  onModelChange: (model: LocalModel) => void;
  onClose: () => void;
  onGenerated: (layer: ThumbnailLayer) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className={styles.imageDialog}
      aria-labelledby="image-studio-title"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
    >
      <section className={styles.modal}>
        <header>
          <h2 id="image-studio-title">Generate image</h2>
          <button type="button" title="Close" onClick={onClose} disabled={busy}>
            <X size={18} />
          </button>
        </header>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setBusy(true);
            setMessage('Generating locally. This may take several minutes.');
            void window.voicy
              .generateThumbnailImage(prompt, model)
              .then(onGenerated)
              .catch((error: unknown) =>
                setMessage(error instanceof Error ? error.message : 'Image generation failed.')
              )
              .finally(() => setBusy(false));
          }}
        >
          <label className={styles.modelField}>
            Image model
            <select
              aria-label="Image model"
              value={model}
              disabled={busy}
              onChange={(event) => onModelChange(event.target.value as LocalModel)}
            >
              {thumbnailImageModels
                .filter((entry) => entry.id !== 'gpt-image-2')
                .map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))}
            </select>
          </label>
          <label className={styles.modelField}>
            Image prompt
            <textarea
              autoFocus
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              required
              maxLength={2000}
              rows={6}
              disabled={busy}
              placeholder="Describe the complete image in English…"
            />
          </label>
          <p>
            2048 × 2048. Uses local ComfyUI; start it in Home Automation’s Services. The model name is saved with the
            image.
          </p>
          <p role="status" aria-live="polite">
            {message}
          </p>
          <button className={styles.generate} type="submit" disabled={busy || !prompt.trim()}>
            {busy ? <LoaderCircle className={styles.spin} size={18} /> : <Sparkles size={18} />}{' '}
            {busy ? 'Generating…' : 'Generate image'}
          </button>
        </form>
      </section>
    </dialog>
  );
}
