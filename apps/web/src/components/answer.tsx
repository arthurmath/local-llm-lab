import type { ReactNode } from 'react';
import { textOf, type Generation } from '../lib/generation.ts';
import { ErrorNote } from './controls.tsx';
import { Markdown } from './markdown.tsx';
import { TokenInspector } from './token-view.tsx';

const WAITING: Partial<Record<Generation['phase'], string>> = {
  loading: 'Chargement du modèle en mémoire…',
  waiting: 'Lecture du prompt…',
};

interface AnswerProps {
  generation: Generation;
  showProbabilities: boolean;
  /** Affiché sous le texte quand la génération est terminée. */
  footer?: ReactNode;
}

export function Answer({ generation, showProbabilities, footer }: AnswerProps) {
  const { phase, tokens, cutAt, error } = generation;
  const thinking = textOf(generation, 'thinking').trim();
  const answer = textOf(generation, 'answer');
  const waiting = WAITING[phase];
  const thinkingTokens = tokens.filter((token) => token.kind === 'thinking').length;
  const hasProbabilities = tokens.some((token) => token.logprob !== undefined);

  return (
    <div className="answer" aria-busy={phase === 'streaming'}>
      {waiting ? (
        <p className="waiting" role="status">
          {waiting}
        </p>
      ) : null}
      {thinking ? (
        <details className="thinking" open={answer === ''}>
          <summary>
            {answer === '' && phase === 'streaming' ? 'Réflexion en cours' : 'Réflexion'}
            <span className="num">
              {thinkingTokens} tokens{cutAt === null ? '' : ', coupée par le budget'}
            </span>
          </summary>
          <p>{thinking}</p>
        </details>
      ) : null}
      {answer ? (
        showProbabilities && hasProbabilities ? (
          <TokenInspector
            tokens={tokens.filter((token) => token.kind === 'answer')}
            label="Réponse par token"
          />
        ) : (
          <Markdown text={answer} />
        )
      ) : null}
      {phase === 'done' && !answer ? (
        <p className="hint">
          La limite de tokens a été atteinte avant la réponse. Augmente la longueur maximale ou réduis la
          réflexion.
        </p>
      ) : null}
      {phase === 'stopped' ? <p className="hint">Génération arrêtée.</p> : null}
      {error ? <ErrorNote message={error} /> : null}
      {footer}
    </div>
  );
}
