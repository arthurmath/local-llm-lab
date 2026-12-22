import { memo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { formatPercent, visibleToken } from '../lib/format.ts';
import type { GeneratedToken } from '../lib/generation.ts';

interface TokenViewProps {
  tokens: readonly GeneratedToken[];
  selected: number | null;
  onSelect: (index: number) => void;
  label: string;
}

/** Texte découpé en tokens. Plus le fond est marqué, plus le modèle a hésité. */
export const TokenView = memo(function TokenView({ tokens, selected, onSelect, label }: TokenViewProps) {
  const pick = (event: PointerEvent<HTMLElement>) => {
    const index = (event.target as HTMLElement).dataset.index;
    if (index !== undefined) onSelect(Number(index));
  };
  // Des milliers de boutons satureraient la navigation au clavier : un seul arrêt, puis les flèches.
  const move = (event: KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    onSelect(Math.max(0, Math.min(tokens.length - 1, (selected ?? -1) + step)));
  };
  return (
    <div
      className="token-view"
      tabIndex={0}
      role="group"
      aria-label={`${label}. Flèches gauche et droite pour parcourir les tokens.`}
      onPointerOver={(event) => {
        if (event.pointerType === 'mouse') pick(event);
      }}
      onPointerDown={pick}
      onKeyDown={move}
    >
      {tokens.map((token, index) => (
        <span
          key={index}
          data-index={index}
          className={index === selected ? 'token selected' : 'token'}
          style={{
            '--doubt-level': `${token.logprob === undefined ? 0 : (1 - Math.exp(token.logprob)) * 100}%`,
          }}
        >
          {token.text}
        </span>
      ))}
    </div>
  );
});

export function Alternatives({ token }: { token: GeneratedToken | undefined }) {
  if (!token)
    return <p className="hint">Survole un token pour voir ce que le modèle aurait pu écrire à sa place.</p>;
  return (
    <ol className="alternatives" aria-label="Candidats pour ce token">
      {(token.alternatives ?? []).slice(0, 6).map((candidate, index) => {
        const probability = Math.exp(candidate.logprob);
        return (
          <li key={index} className={candidate.token === token.text ? 'chosen' : undefined}>
            <code>{visibleToken(candidate.token)}</code>
            <span className="candidate-track">
              <span style={{ width: `${probability * 100}%` }} />
            </span>
            <span className="num">{formatPercent(probability, 1)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Texte tokenisé et candidats du token survolé, dans un même bloc. */
export function TokenInspector({ tokens, label }: { tokens: readonly GeneratedToken[]; label: string }) {
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <div className="token-inspector">
      <TokenView tokens={tokens} selected={selected} onSelect={setSelected} label={label} />
      <Alternatives token={selected === null ? undefined : tokens[selected]} />
    </div>
  );
}
