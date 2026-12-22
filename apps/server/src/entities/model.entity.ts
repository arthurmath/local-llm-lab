import {
  decodeCeiling,
  ENGINE_LABELS,
  launchMemoryBytes,
  type EngineSettings,
  type ModelBuild,
  type ModelCard,
  type ThinkingLevel,
} from '@lab/shared';
import type { ModelDefinition } from '../models/model-definition.ts';
import { AppError } from './errors.ts';

/** Un modèle dans un format précis, prêt à être servi par un moteur. */
export class ServableModel {
  readonly card: ModelCard;
  readonly build: ModelBuild;
  readonly renderResumedPrompt: ModelDefinition['renderResumedPrompt'];

  constructor(definition: ModelDefinition, build: ModelBuild) {
    this.card = definition.card;
    this.build = build;
    this.renderResumedPrompt = definition.renderResumedPrompt;
  }

  requiredBytes(settings: EngineSettings): number {
    return launchMemoryBytes(this.card.architecture, this.build, settings);
  }

  theoreticalTokensPerSecond(
    bandwidthBytesPerSecond: number,
    settings: EngineSettings,
    contextTokens: number,
    concurrency = 1,
  ): number {
    return decodeCeiling({
      bandwidthBytesPerSecond,
      architecture: this.card.architecture,
      build: this.build,
      contextTokens,
      concurrency: Math.min(concurrency, settings.maxParallel),
      kvType: this.build.engine === 'ollama' ? settings.kvCacheType : 'f16',
    });
  }

  assertSupports(options: { thinking: ThinkingLevel; hasImages: boolean }): void {
    if (options.hasImages && !this.build.vision) {
      throw new AppError(
        `${this.card.name} n'accepte pas les images sur ${ENGINE_LABELS[this.build.engine]}.`,
      );
    }
    if (!this.card.thinkingLevels.includes(options.thinking)) {
      throw new AppError(`${this.card.name} n'a pas de niveau de réflexion « ${options.thinking} ».`);
    }
  }
}
