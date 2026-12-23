import type { TokenCountResponse } from '@lab/shared';
import { useEffect, useState } from 'react';
import { postJson } from '../lib/api.ts';
import { formatNumber } from '../lib/format.ts';

const TYPING_PAUSE_MS = 250;

type Count =
  { state: 'pending' } | { state: 'done'; tokens: number | null } | { state: 'error'; message: string };

/** Taille du prompt système, comptée par le tokenizer du modèle. */
export function PromptTokens({ buildId, prompt }: { buildId: string; prompt: string }) {
  const [count, setCount] = useState<Count>({ state: 'pending' });

  useEffect(() => {
    if (prompt === '') return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      postJson<TokenCountResponse>('/api/tokens', { buildId, text: prompt }, abort.signal).then(
        ({ tokens }) => {
          if (!abort.signal.aborted) setCount({ state: 'done', tokens });
        },
        (error: unknown) => {
          if (abort.signal.aborted) return;
          console.warn('Comptage des tokens impossible', error);
          setCount({ state: 'error', message: error instanceof Error ? error.message : String(error) });
        },
      );
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [buildId, prompt]);

  if (prompt === '') return <p className="hint">Aucun prompt système envoyé.</p>;
  if (count.state === 'error') return <p className="hint bad">Comptage impossible : {count.message}</p>;
  if (count.state === 'pending') return <p className="hint">Comptage des tokens…</p>;
  if (count.tokens === null) {
    return <p className="hint">Nombre de tokens disponible une fois le modèle téléchargé.</p>;
  }
  return (
    <p className="hint num">
      {formatNumber(count.tokens)} {count.tokens > 1 ? 'tokens' : 'token'}
    </p>
  );
}
