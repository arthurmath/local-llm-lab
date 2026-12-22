import { ArrowUp, ImagePlus, Square, X } from 'lucide-react';
import { useRef, useState, type ClipboardEvent, type SyntheticEvent } from 'react';
import { readImage } from '../lib/image.ts';
import { ErrorNote } from './controls.tsx';

const MAX_IMAGES = 4;

interface ComposerProps {
  running: boolean;
  /** Raison pour laquelle les images sont refusées, ou null si elles passent. */
  imagesBlocked: string | null;
  onSend: (text: string, images: string[]) => void;
  onStop: () => void;
}

export function Composer({ running, imagesBlocked, onSend, onStop }: ComposerProps) {
  const [text, setText] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const attached = imagesBlocked === null ? images : [];
  const ready = !running && (text.trim() !== '' || attached.length > 0);

  const attach = async (files: readonly File[]) => {
    setError(null);
    try {
      const added = await Promise.all(files.map(readImage));
      setImages((previous) => [...previous, ...added].slice(0, MAX_IMAGES));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };
  const submit = (event?: SyntheticEvent) => {
    event?.preventDefault();
    if (!ready) return;
    onSend(text.trim() || 'Décris cette image.', attached);
    setText('');
    setImages([]);
  };
  const paste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));
    if (files.length === 0) return;
    event.preventDefault();
    if (imagesBlocked) setError(imagesBlocked);
    else void attach(files);
  };

  return (
    <form className="composer" onSubmit={submit}>
      {error ? <ErrorNote message={error} /> : null}
      {images.length > 0 && imagesBlocked ? (
        <p className="hint">{imagesBlocked} L’image ne sera pas envoyée.</p>
      ) : null}
      {attached.length > 0 ? (
        <ul className="attachments">
          {attached.map((image, index) => (
            <li key={index}>
              <img src={image} alt={`Image jointe ${index + 1}`} />
              <button
                type="button"
                className="icon-button"
                aria-label={`Retirer l'image ${index + 1}`}
                onClick={() => setImages((previous) => previous.filter((_, i) => i !== index))}
              >
                <X aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="composer-row">
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          hidden
          onChange={(event) => {
            void attach([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <button
          type="button"
          className="icon-button"
          disabled={imagesBlocked !== null}
          title={imagesBlocked ?? 'Joindre une image'}
          aria-label="Joindre une image"
          onClick={() => picker.current?.click()}
        >
          <ImagePlus aria-hidden="true" />
        </button>
        <textarea
          rows={1}
          value={text}
          placeholder="Écris ton message"
          aria-label="Message"
          onChange={(event) => setText(event.target.value)}
          onPaste={paste}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) submit(event);
          }}
        />
        {running ? (
          <button
            type="button"
            className="icon-button solid"
            aria-label="Arrêter la génération"
            onClick={onStop}
          >
            <Square aria-hidden="true" />
          </button>
        ) : (
          <button type="submit" className="icon-button solid" aria-label="Envoyer" disabled={!ready}>
            <ArrowUp aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  );
}
