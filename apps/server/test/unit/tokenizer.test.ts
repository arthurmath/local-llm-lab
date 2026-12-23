import { describe, expect, it } from 'vitest';
import { parseGgufMetadata } from '../../src/infra/gguf.ts';
import { ggufTokenizerJson } from '../../src/infra/tokenizer.ts';
import { ggufFile, tinyTokenizer } from '../fixtures/gguf.ts';

describe('parseGgufMetadata', () => {
  it('lit les textes, les nombres et les listes', () => {
    const metadata = parseGgufMetadata(
      ggufFile({ nom: 'été', couches: 40, tokens: ['a', 'b'], types: [1, 3] }),
    );
    expect(Object.fromEntries(metadata)).toEqual({
      nom: 'été',
      couches: 40,
      tokens: ['a', 'b'],
      types: [1, 3],
    });
  });

  it('refuse un autre format ou un fichier tronqué', () => {
    expect(() => parseGgufMetadata(Buffer.from('PK'.padEnd(32)))).toThrow('GGUF');
    expect(() => parseGgufMetadata(ggufFile({ nom: 'un texte assez long' }).subarray(0, -4))).toThrow();
  });
});

describe('ggufTokenizerJson', () => {
  it('refuse un découpage inconnu plutôt que de donner un compte faux', () => {
    const metadata = new Map(Object.entries({ ...tinyTokenizer, 'tokenizer.ggml.pre': 'martien' }));
    expect(() => ggufTokenizerJson(metadata)).toThrow('martien');
  });
});
