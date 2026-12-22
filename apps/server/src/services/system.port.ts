import type { Hardware, SystemStats } from '@lab/shared';

export interface SystemProbe {
  hardware(): Promise<Hardware>;
  stats(): Promise<SystemStats>;
}
