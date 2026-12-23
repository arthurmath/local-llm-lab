import type { GenerationMetrics, SessionLatency } from '@lab/shared';
import { formatMs, formatNumber, formatPercent, formatRate } from '../lib/format.ts';
import { Stat } from './controls.tsx';

interface MetricsProps {
  metrics: GenerationMetrics;
  session: SessionLatency | null;
}

const FINISH: Record<string, string> = {
  stop: 'réponse terminée',
  length: 'limite de tokens atteinte',
};

export function Metrics({ metrics, session }: MetricsProps) {
  const { decodeTokensPerSecond: real, theoreticalTokensPerSecond: ceiling } = metrics;
  const ratio = real === null ? null : real / ceiling;
  return (
    <dl className="metrics">
      <Stat
        label="Débit"
        value={`${formatRate(real)} tok/s`}
        title="Tokens générés par seconde, après le premier"
        detail={
          <>
            <span className="meter" aria-hidden="true">
              <span style={{ width: `${Math.min(1, ratio ?? 0) * 100}%` }} />
            </span>
            {formatPercent(ratio)} des {formatRate(ceiling)} théoriques
          </>
        }
      />
      <Stat
        label="TTFT"
        value={formatMs(metrics.ttftMs)}
        title="Temps jusqu'au premier token"
        detail={
          metrics.cachedPromptTokens > 0
            ? `${formatNumber(metrics.promptTokens)} tokens input, dont ${formatNumber(metrics.cachedPromptTokens)} déjà en cache`
            : `${formatNumber(metrics.promptTokens)} tokens input`
        }
      />
      <Stat
        label="Latence p95"
        value={formatMs(session?.totalMs.p95)}
        title="95 % des réponses de ce modèle ont pris moins de temps que cela"
        detail={
          session
            ? `sur ${session.totalMs.count} réponse${session.totalMs.count > 1 ? 's' : ''}, TTFT p95 ${formatMs(session.ttftMs.p95)}`
            : undefined
        }
      />
      <Stat
        label="Entre deux tokens"
        value={formatMs(metrics.interTokenP50Ms)}
        title="Temps médian entre deux tokens"
        detail={`p95 ${formatMs(metrics.interTokenP95Ms)}`}
      />
      <Stat
        label="Total"
        value={formatMs(metrics.totalMs)}
        detail={`${formatNumber(metrics.outputTokens)} tokens output${
          metrics.thinkingTokens > 0 ? `, dont ${formatNumber(metrics.thinkingTokens)} de réflexion` : ''
        }, ${FINISH[metrics.finishReason] ?? metrics.finishReason}`}
      />
    </dl>
  );
}
