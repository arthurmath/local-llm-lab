import type { EngineName } from '@lab/shared';
import type { CatalogService } from './catalog.service.ts';
import type { InferenceEngine, TokenCounter } from './engine.port.ts';

/** Compte les tokens d'un texte avec le tokenizer du modèle, sans charger ses poids. */
export class TokenService {
  readonly #engines: Record<EngineName, InferenceEngine>;
  readonly #catalog: CatalogService;
  /** Un seul tokenizer gardé : chacun pèse des dizaines de Mo, sur une machine où la mémoire est comptée. */
  #current: { buildId: string; counter: Promise<TokenCounter | null> } | null = null;

  constructor(engines: Record<EngineName, InferenceEngine>, catalog: CatalogService) {
    this.#engines = engines;
    this.#catalog = catalog;
  }

  /** `null` quand le modèle n'est pas téléchargé : son tokenizer est livré avec lui. */
  async count(buildId: string, text: string): Promise<number | null> {
    const counter = await this.#counterOf(buildId);
    return counter ? counter(text) : null;
  }

  async #counterOf(buildId: string): Promise<TokenCounter | null> {
    if (this.#current?.buildId === buildId) return this.#current.counter;
    const { build } = this.#catalog.servable(buildId);
    const entry = { buildId, counter: this.#engines[build.engine].loadTokenizer(build.ref) };
    this.#current = entry;
    const forget = () => {
      if (this.#current === entry) this.#current = null;
    };
    try {
      const counter = await entry.counter;
      // Le modèle peut être téléchargé plus tard : on ne retient pas son absence.
      if (!counter) forget();
      return counter;
    } catch (error) {
      forget();
      throw error;
    }
  }
}
