import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Tokenizer } from '@huggingface/tokenizers';
import { z } from 'zod';
import type { TokenCounter } from '../services/engine.port.ts';
import { readGgufMetadata, type GgufValue } from './gguf.ts';

/**
 * GGUF ne garde que le nom du découpage en mots, pas son expression régulière.
 * Celles-ci viennent des tokenizer.json d'origine : `default` désigne Ministral 3, `glm4` GLM-4.7.
 */
const SPLIT_PATTERNS: Record<string, string> = {
  default:
    '[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]*[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]+|[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]+[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]*|\\p{N}| ?[^\\s\\p{L}\\p{N}]+[\\r\\n/]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+',
  glm4: "(?i:'s|'t|'re|'ve|'m|'ll|'d)|[^\\r\\n\\p{L}\\p{N}]?\\p{L}+|\\p{N}{1,3}| ?[^\\s\\p{L}\\p{N}]+[\\r\\n]*|\\s*[\\r\\n]+|\\s+(?!\\S)|\\s+",
};
/** Types de tokens GGUF reconnus d'un bloc dans le texte : contrôle (3) et ajoutés (4). */
const CONTROL = 3;
const USER_DEFINED = 4;

const ggufTokenizerSchema = z.object({
  pre: z.string(),
  tokens: z.array(z.string()),
  types: z.array(z.number()),
  merges: z.array(z.string()),
});

export async function huggingFaceCounter(directory: string): Promise<TokenCounter> {
  const [tokenizer, config] = await Promise.all(
    ['tokenizer.json', 'tokenizer_config.json'].map(
      async (name) => JSON.parse(await readFile(join(directory, name), 'utf8')) as object,
    ),
  );
  return counter(tokenizer ?? {}, config ?? {});
}

export async function ggufCounter(path: string): Promise<TokenCounter> {
  return counter(ggufTokenizerJson(await readGgufMetadata(path)), {});
}

/** Reconstruit un tokenizer.json à partir des métadonnées GGUF. */
export function ggufTokenizerJson(metadata: ReadonlyMap<string, GgufValue>): object {
  const { pre, tokens, types, merges } = ggufTokenizerSchema.parse({
    pre: metadata.get('tokenizer.ggml.pre'),
    tokens: metadata.get('tokenizer.ggml.tokens'),
    types: metadata.get('tokenizer.ggml.token_type'),
    merges: metadata.get('tokenizer.ggml.merges'),
  });
  const pattern = SPLIT_PATTERNS[pre];
  // Un découpage supposé donnerait un compte faux sans que rien ne le signale.
  if (!pattern) throw new Error(`Découpage GGUF inconnu : ${pre}. Ajoute-le à SPLIT_PATTERNS.`);
  return {
    added_tokens: tokens.flatMap((content, id) =>
      types[id] === CONTROL || types[id] === USER_DEFINED
        ? [{ id, content, special: types[id] === CONTROL, normalized: false }]
        : [],
    ),
    normalizer: null,
    pre_tokenizer: {
      type: 'Sequence',
      pretokenizers: [
        { type: 'Split', pattern: { Regex: pattern }, behavior: 'Isolated', invert: false },
        { type: 'ByteLevel', add_prefix_space: false, trim_offsets: false, use_regex: false },
      ],
    },
    post_processor: null,
    decoder: { type: 'ByteLevel' },
    model: {
      type: 'BPE',
      vocab: Object.fromEntries(tokens.map((token, id) => [token, id])),
      merges,
      ignore_merges: false,
    },
  };
}

function counter(tokenizerJson: object, config: object): TokenCounter {
  const tokenizer = new Tokenizer(tokenizerJson, config);
  // Sans les balises du gabarit de conversation : on mesure le texte lui-même.
  return (text) => tokenizer.encode(text, { add_special_tokens: false }).ids.length;
}
