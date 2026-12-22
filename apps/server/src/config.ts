import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { defaultHfCacheDir } from './infra/hf-cache.ts';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const port = (fallback: number) => z.coerce.number().int().min(1024).max(65_535).default(fallback);

const schema = z.object({
  LAB_PORT: port(4300),
  LAB_VLLM_PORT: port(8011),
  LAB_OLLAMA_PORT: port(11_436),
  LAB_VLLM_COMMAND: z.string().default('vllm'),
  LAB_OLLAMA_COMMAND: z.string().default('ollama'),
  LAB_HF_CACHE: z.string().default(defaultHfCacheDir()),
  LAB_DATA_DIR: z.string().default(`${root}/data`),
  LAB_WEB_DIR: z.string().default(`${root}/apps/web/dist`),
  /** Bande passante mémoire en Go/s, pour une puce absente de la table Apple. */
  LAB_BANDWIDTH_GB: z.coerce.number().positive().optional(),
  /** Moteurs factices, pour les tests de bout en bout sans GPU. */
  LAB_SIMULATED: z.enum(['0', '1']).default('0'),
});

export type Config = z.infer<typeof schema>;

export function readConfig(env: NodeJS.ProcessEnv): Config {
  const result = schema.safeParse(env);
  if (!result.success) throw new Error(`Configuration invalide :\n${z.prettifyError(result.error)}`);
  return result.data;
}
