export const MISSING = 'n. d.';

export function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return MISSING;
  return value.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** Une décimale sous 100, aucune au-delà : la précision affichée suit la précision utile. */
export function formatRate(value: number | null | undefined): string {
  return formatNumber(value, value !== null && value !== undefined && value < 100 ? 1 : 0);
}

export function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return MISSING;
  if (ms < 1000) return `${formatNumber(ms)} ms`;
  return `${formatNumber(ms / 1000, ms < 10_000 ? 2 : 1)} s`;
}

/** Graduation d'axe : la plus courte écriture exacte. */
export function formatMsTick(ms: number): string {
  if (ms === 0) return '0';
  return ms < 1000 ? `${formatNumber(ms)} ms` : `${(ms / 1000).toLocaleString('fr-FR')} s`;
}

export function formatGb(bytes: number | null | undefined, digits = 1): string {
  return bytes === null || bytes === undefined ? MISSING : `${formatNumber(bytes / 1e9, digits)} Go`;
}

/** Choisit l'unité selon la taille : utile pour passer d'un token (Ko) à une conversation (Mo). */
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${formatNumber(bytes / 1e9, 2)} Go`;
  if (bytes >= 1e6) return `${formatNumber(bytes / 1e6)} Mo`;
  return `${formatNumber(bytes / 1e3)} Ko`;
}

export function formatPercent(ratio: number | null | undefined, digits = 0): string {
  return ratio === null || ratio === undefined ? MISSING : `${formatNumber(ratio * 100, digits)} %`;
}

export function formatParams(count: number): string {
  return count >= 1e9 ? `${formatNumber(count / 1e9, 1)} Md` : `${formatNumber(count / 1e6)} M`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('fr-FR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Rend visibles les espaces et sauts de ligne, qui font partie des tokens. */
export function visibleToken(token: string): string {
  if (token === '') return '(vide)';
  return token.replaceAll('\n', '↵').replaceAll('\t', '⇥').replace(/^ /, '␣');
}
