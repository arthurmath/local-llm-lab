import { ENGINE_LABELS, type EngineName } from '@lab/shared';

/** Carré bleu pour vLLM, rond orange pour Ollama : la forme double la couleur. */
export function EngineMark({ engine }: { engine: EngineName }) {
  return (
    <span className="engine-mark">
      <span className={`engine-dot engine-${engine}`} aria-hidden="true" />
      {ENGINE_LABELS[engine]}
    </span>
  );
}
