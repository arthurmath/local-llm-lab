import { z } from 'zod';
import type { ModelCard } from './catalog.ts';
import type { Distribution } from './stats.ts';

export const samplingSchema = z.object({
  temperature: z.number().min(0).max(2),
  topP: z.number().gt(0).max(1),
  topK: z.number().int().min(0).max(200),
  minP: z.number().min(0).max(1),
  repeatPenalty: z.number().min(0.8).max(2),
  maxTokens: z.number().int().min(1).max(16_384),
  seed: z.number().int().min(0).nullable(),
});
export type Sampling = z.infer<typeof samplingSchema>;

/** Réglages fixés au lancement du moteur : les changer impose de le redémarrer. */
export const engineSettingsSchema = z.object({
  contextTokens: z.number().int().min(512).max(65_536),
  maxParallel: z.number().int().min(1).max(64),
  /** Ollama seulement : précision du KV cache. */
  kvCacheType: z.enum(['f16', 'q8_0', 'q4_0']),
  /** vLLM seulement : réserve de KV cache partagée entre toutes les requêtes. */
  kvCacheGb: z.number().min(0.25).max(12),
  /** vLLM seulement : réutiliser le calcul des débuts de prompt identiques. */
  prefixCaching: z.boolean(),
});
export type EngineSettings = z.infer<typeof engineSettingsSchema>;

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  contextTokens: 8192,
  maxParallel: 4,
  kvCacheType: 'f16',
  // 2,5 Go font swapper un Mac de 24 Go dès qu'un navigateur est ouvert ; 1,5 Go passe.
  kvCacheGb: 1.5,
  prefixCaching: true,
};

/** Deux requêtes aux mêmes réglages partagent le moteur déjà chargé. */
export function sameEngineSettings(a: EngineSettings, b: EngineSettings): boolean {
  return (Object.keys(a) as (keyof EngineSettings)[]).every((key) => a[key] === b[key]);
}

const imageSchema = z.string().regex(/^data:image\/(png|jpeg|webp);base64,/, 'Image attendue en data URL');

export const chatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().max(200_000),
  images: z.array(imageSchema).max(4).optional(),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

const MAX_SYSTEM_PROMPT_CHARS = 20_000;

export const chatRequestSchema = z.object({
  buildId: z.string(),
  settings: engineSettingsSchema,
  sampling: samplingSchema,
  thinking: z.enum(['off', 'low', 'medium', 'high']),
  systemPrompt: z.string().max(MAX_SYSTEM_PROMPT_CHARS).optional(),
  /** Nombre d'alternatives renvoyées pour chaque token. 0 désactive les probabilités. */
  topLogprobs: z.number().int().min(0).max(20),
  messages: z.array(chatMessageSchema).min(1),
});
export type ChatRequest = z.infer<typeof chatRequestSchema>;

export const tokenCountRequestSchema = z.object({
  buildId: z.string(),
  text: z.string().max(MAX_SYSTEM_PROMPT_CHARS),
});
export interface TokenCountResponse {
  /** `null` quand le modèle, donc son tokenizer, n'est pas téléchargé. */
  tokens: number | null;
}

export const loadRequestSchema = z.object({ buildId: z.string(), settings: engineSettingsSchema });
export type LoadRequest = z.infer<typeof loadRequestSchema>;

export const CONCURRENCY_LEVELS = [1, 4, 16, 32] as const;

export const benchmarkRequestSchema = z.object({
  buildId: z.string(),
  settings: engineSettingsSchema,
  levels: z.array(z.number().int().min(1).max(64)).min(1).max(8),
  outputTokens: z.number().int().min(8).max(2048),
  promptTokens: z.number().int().min(16).max(4096),
});
export type BenchmarkRequest = z.infer<typeof benchmarkRequestSchema>;

export type TokenKind = 'thinking' | 'answer';

export interface TokenAlternative {
  token: string;
  logprob: number;
}

export interface GenerationMetrics {
  promptTokens: number;
  cachedPromptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  ttftMs: number;
  totalMs: number;
  /** Débit de génération, premier token exclu puisqu'il est compté dans le TTFT. */
  decodeTokensPerSecond: number | null;
  /** Débit de lecture du prompt. Approché par prompt / TTFT quand le moteur ne le mesure pas. */
  prefillTokensPerSecond: number | null;
  theoreticalTokensPerSecond: number;
  interTokenP50Ms: number | null;
  interTokenP95Ms: number | null;
  finishReason: string;
}

export interface SessionLatency {
  ttftMs: Distribution;
  totalMs: Distribution;
}

export type ChatEvent =
  | { type: 'engine'; status: EngineStatus }
  | { type: 'token'; kind: TokenKind; text: string; logprob?: number; alternatives?: TokenAlternative[] }
  | { type: 'budget'; tokens: number }
  | { type: 'done'; metrics: GenerationMetrics; session: SessionLatency | null }
  | { type: 'error'; message: string };

export type EnginePhase = 'idle' | 'starting' | 'ready' | 'stopping' | 'failed';

export interface EngineStatus {
  phase: EnginePhase;
  buildId: string | null;
  settings: EngineSettings | null;
  loadMs: number | null;
  message: string | null;
}

/** Ce que le moteur dit de lui-même. `null` quand il n'expose pas l'information. */
export interface EngineLiveStats {
  running: number;
  waiting: number;
  kvCacheUsage: number | null;
  kvCacheTokens: number | null;
  prefixCacheHitRate: number | null;
}

export interface SystemStats {
  gpuUtilization: number | null;
  gpuMemoryBytes: number | null;
  freeMemoryRatio: number | null;
  swapUsedBytes: number | null;
}

export interface LiveSnapshot {
  engine: EngineStatus;
  live: EngineLiveStats | null;
  system: SystemStats;
  logs: string[];
}

export interface RequestTrace {
  index: number;
  /** Tous les instants sont en ms depuis le départ de la vague. */
  startMs: number;
  firstTokenMs: number | null;
  endMs: number | null;
  tokens: number;
  error: string | null;
}

export interface LevelResult {
  concurrency: number;
  wallMs: number;
  outputTokens: number;
  failed: number;
  totalTokensPerSecond: number;
  theoreticalTokensPerSecond: number;
  perRequestTokensPerSecond: Distribution | null;
  ttftMs: Distribution | null;
  latencyMs: Distribution | null;
  traces: RequestTrace[];
}

export interface BenchmarkRun {
  id: string;
  startedAt: string;
  buildId: string;
  settings: EngineSettings;
  outputTokens: number;
  promptTokens: number;
  levels: LevelResult[];
}

export type BenchmarkEvent =
  | { type: 'engine'; status: EngineStatus }
  | { type: 'level-start'; concurrency: number }
  | { type: 'progress'; concurrency: number; traces: RequestTrace[] }
  | { type: 'level-done'; result: LevelResult }
  | { type: 'done'; run: BenchmarkRun }
  | { type: 'error'; message: string };

export interface CpuCluster {
  /** Nom donné par macOS : « Super », « Performance », « Efficiency ». */
  name: string;
  cores: number;
}

export interface Hardware {
  chip: string;
  /** Identifiant Apple, par exemple « Mac17,3 ». */
  model: string | null;
  osVersion: string | null;
  cpuClusters: CpuCluster[] | null;
  gpuCores: number | null;
  memoryBytes: number;
  /** Mémoire que Metal recommande de ne pas dépasser pour le GPU : la vraie limite sur un Mac. */
  gpuBudgetBytes: number;
  bandwidthBytesPerSecond: number;
  bandwidthSource: 'apple' | 'env' | 'fallback';
}

export interface CatalogResponse {
  models: ModelCard[];
  installedBuilds: string[];
  hardware: Hardware;
  engines: { vllm: boolean; ollama: boolean };
  defaultSystemPrompt: string;
  /** Vrai quand les moteurs sont factices : l'interface doit le dire. */
  simulated: boolean;
}
