import type { ChatMessage, EngineName, ThinkingLevel } from '@lab/shared';
import { textOf, type Generation } from './generation.ts';

export interface Turn {
  id: string;
  text: string;
  images: string[];
  /** Réglages utilisés, gardés avec la réponse : le panneau peut changer ensuite. */
  modelName: string;
  engine: EngineName;
  temperature: number;
  thinking: ThinkingLevel;
  generation: Generation;
}

/** Historique envoyé au modèle. Un échange sans réponse est omis : deux messages « user » de suite cassent les gabarits. */
export function historyOf(
  turns: readonly Turn[],
  next: { text: string; images: string[] },
  vision: boolean,
): ChatMessage[] {
  const user = (text: string, images: string[]): ChatMessage => ({
    role: 'user',
    content: text,
    ...(vision && images.length > 0 ? { images } : {}),
  });
  const past = turns.flatMap((turn): ChatMessage[] => {
    const answer = textOf(turn.generation, 'answer').trim();
    return answer ? [user(turn.text, turn.images), { role: 'assistant', content: answer }] : [];
  });
  return [...past, user(next.text, next.images)];
}
