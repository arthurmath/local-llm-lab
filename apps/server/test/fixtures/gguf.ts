type Value = string | number | string[] | number[];

/** Trois lettres, une fusion « ab » et un token de contrôle. */
export const tinyTokenizer = {
  'tokenizer.ggml.pre': 'glm4',
  'tokenizer.ggml.tokens': ['a', 'b', 'c', 'ab', '<fin>'],
  'tokenizer.ggml.token_type': [1, 1, 1, 1, 3],
  'tokenizer.ggml.merges': ['a b'],
};

const UINT32 = 4;
const STRING = 8;
const ARRAY = 9;

/** Écrit un fichier GGUF sans poids, avec ces métadonnées. */
export function ggufFile(metadata: Record<string, Value>): Buffer {
  const entries = Object.entries(metadata);
  return Buffer.concat([
    Buffer.from('GGUF'),
    uint32(3),
    uint64(0),
    uint64(entries.length),
    ...entries.flatMap(([key, value]) => [text(key), ...typed(value)]),
  ]);
}

function typed(value: Value): Buffer[] {
  if (Array.isArray(value)) {
    const type = typeof value[0] === 'string' ? STRING : UINT32;
    return [uint32(ARRAY), uint32(type), uint64(value.length), ...value.map(scalar)];
  }
  return [uint32(typeof value === 'string' ? STRING : UINT32), scalar(value)];
}

function scalar(value: string | number): Buffer {
  return typeof value === 'string' ? text(value) : uint32(value);
}

function text(value: string): Buffer {
  const bytes = Buffer.from(value);
  return Buffer.concat([uint64(bytes.length), bytes]);
}

function uint32(value: number): Buffer {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(value);
  return bytes;
}

function uint64(value: number): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
}
