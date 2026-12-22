import type { ModelCard } from '@lab/shared';
import { AppError } from '../entities/errors.ts';
import { ServableModel } from '../entities/model.entity.ts';
import type { ModelDefinition } from '../models/model-definition.ts';

export class CatalogService {
  readonly models: readonly ModelCard[];
  readonly #byBuild = new Map<string, ServableModel>();

  constructor(definitions: readonly ModelDefinition[]) {
    this.models = definitions.map((definition) => definition.card);
    for (const definition of definitions) {
      for (const build of definition.card.builds)
        this.#byBuild.set(build.id, new ServableModel(definition, build));
    }
  }

  servable(buildId: string): ServableModel {
    const model = this.#byBuild.get(buildId);
    if (!model) throw new AppError(`Modèle inconnu : ${buildId}`, 404);
    return model;
  }
}
