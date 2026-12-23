import type {
  ChatMessage,
  EngineLiveStats,
  EngineSettings,
  Sampling,
  TokenAlternative,
  TokenKind,
} from '@lab/shared';
import type { EngineUsage } from '../entities/generation.entity.ts';
import type { ServableModel } from '../entities/model.entity.ts';

export type EngineChunk =
  | { type: 'token'; kind: TokenKind; text: string; logprob?: number; alternatives?: TokenAlternative[] }
  | ({ type: 'usage' } & EngineUsage);

export interface GenerationRequest {
  model: ServableModel;
  settings: EngineSettings;
  systemPrompt: string;
  messages: ChatMessage[];
  sampling: Sampling;
  thinking: boolean;
  topLogprobs: number;
  /** Continue jusqu'à maxTokens même si le modèle veut s'arrêter : indispensable pour comparer des débits. */
  ignoreEndOfSequence?: boolean;
  /** Reprend après une réflexion interrompue : le moteur la referme et passe directement à la réponse. */
  resumeAfterThinking?: string;
}

/** Nombre de tokens d'un texte brut, sans les balises de conversation. */
export type TokenCounter = (text: string) => number;

/** Ce que le domaine attend d'un moteur d'inférence, qu'il s'agisse de vLLM, d'Ollama ou d'un simulateur. */
export interface InferenceEngine {
  /** Résout quand le modèle est chargé et prêt à répondre. */
  launch(model: ServableModel, settings: EngineSettings, signal: AbortSignal): Promise<void>;
  stop(): Promise<void>;
  generate(request: GenerationRequest, signal: AbortSignal): AsyncIterable<EngineChunk>;
  liveStats(): Promise<EngineLiveStats | null>;
  isAvailable(): Promise<boolean>;
  installedRefs(refs: readonly string[]): Promise<Set<string>>;
  /** Lit le tokenizer sur le disque, moteur arrêté ou non. `null` si le modèle n'est pas téléchargé. */
  loadTokenizer(ref: string): Promise<TokenCounter | null>;
  logs(): string[];
  /** Arrêt immédiat et synchrone, pour la sortie du processus. */
  killNow(): void;
  /** Appelé si le processus meurt sans qu'on l'ait demandé. */
  onCrash(listener: (message: string) => void): void;
}
