import type { ChatMessage, ModelCard } from '@lab/shared';

export interface ResumedPrompt {
  systemPrompt: string;
  messages: ChatMessage[];
  thinking: string;
}

export interface ModelDefinition {
  card: ModelCard;
  /**
   * Prompt brut qui referme une réflexion interrompue. Nécessaire sur Ollama, dont l'API de chat
   * ne sait pas continuer un message : elle rouvre la réflexion et le modèle part en boucle.
   */
  renderResumedPrompt?: (prompt: ResumedPrompt) => string;
}
