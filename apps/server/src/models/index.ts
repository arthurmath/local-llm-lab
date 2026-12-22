import { glm47Flash } from './glm-4.7-flash.model.ts';
import { ministral3 } from './ministral-3-14b.model.ts';
import type { ModelDefinition } from './model-definition.ts';
import { qwen35 } from './qwen3.5-9b.model.ts';

export const MODELS: readonly ModelDefinition[] = [ministral3, qwen35, glm47Flash];
