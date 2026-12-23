import type { Publisher } from '@lab/shared';

interface LogoPath {
  d: string;
  fill: string;
}

/**
 * Mistral AI et Z.ai : tracés issus de @lobehub/icons (MIT), recopiés pour éviter une dépendance.
 * Alibaba : logo de Qwen, vectorisé depuis une image fournie.
 * Le logo de Z.ai est monochrome : `currentColor` le garde lisible en clair comme en sombre.
 */
const LOGOS: Record<Publisher, LogoPath[]> = {
  Alibaba: [
    {
      d: 'M5.37 5.5L8.14 0.56Q8.45 0 9.01 0L11.57 0.04Q12.04 0.04 12.3 0.48L13.65 2.86L20.1 2.86Q20.49 2.86 20.71 3.25L22.09 5.63Q22.27 5.98 22.09 6.32L20.62 8.88L7.28 8.88Z',
      fill: '#072EFE',
    },
    {
      d: 'M5.03 6.02L11.65 17.68L9.75 21.1L4.03 21.18Q3.55 21.18 3.34 20.79L1.91 18.32Q1.69 17.94 1.91 17.55L3.34 15.12L0.13 9.57Q-0.04 9.18 0.13 8.79L1.52 6.37Q1.73 5.98 2.17 5.98Z',
      fill: '#072EFE',
    },
    {
      d: 'M17.03 9.44L20.92 9.44L23.91 14.47Q24.09 14.82 23.91 15.16L22.53 17.63Q22.31 18.02 21.88 18.02L19.02 18.02L15.9 23.52Q15.64 24 15.16 24L12.39 24Q11.96 24 11.74 23.61L10.35 21.1Z',
      fill: '#072EFE',
    },
  ],
  'Mistral AI': [
    { d: 'M3.428 3.4h3.429v3.428H3.428V3.4zm13.714 0h3.43v3.428h-3.43V3.4z', fill: 'gold' },
    { d: 'M3.428 6.828h6.857v3.429H3.429V6.828zm10.286 0h6.857v3.429h-6.857V6.828z', fill: '#FFAF00' },
    { d: 'M3.428 10.258h17.144v3.428H3.428v-3.428z', fill: '#FF8205' },
    {
      d: 'M3.428 13.686h3.429v3.428H3.428v-3.428zm6.858 0h3.429v3.428h-3.429v-3.428zm6.856 0h3.43v3.428h-3.43v-3.428z',
      fill: '#FA500F',
    },
    { d: 'M0 17.114h10.286v3.429H0v-3.429zm13.714 0H24v3.429H13.714v-3.429z', fill: '#E10500' },
  ],
  'Z.ai': [
    {
      d: 'M12.105 2L9.927 4.953H.653L2.83 2h9.276zM23.254 19.048L21.078 22h-9.242l2.174-2.952h9.244zM24 2L9.264 22H0L14.736 2H24z',
      fill: 'currentColor',
    },
  ],
};

/** Décoratif : le nom de l'entreprise est déjà écrit à côté. */
export function PublisherLogo({ publisher }: { publisher: Publisher }) {
  return (
    <svg className="publisher-logo" data-publisher={publisher} viewBox="0 0 24 24" aria-hidden="true">
      {LOGOS[publisher].map(({ d, fill }) => (
        <path key={d} d={d} fill={fill} fillRule="evenodd" />
      ))}
    </svg>
  );
}
