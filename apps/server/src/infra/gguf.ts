import { open } from 'node:fs/promises';

/** Les métadonnées, tokenizer compris, précèdent les poids : moins de 10 Mo pour les modèles du catalogue. */
const HEADER_BYTES = 32 * 1024 * 1024;

export type GgufValue = number | bigint | boolean | string | GgufValue[];

/** Lit les métadonnées d'un fichier GGUF sans charger ses poids. */
export async function readGgufMetadata(path: string): Promise<Map<string, GgufValue>> {
  const file = await open(path);
  try {
    const { size } = await file.stat();
    const header = Buffer.alloc(Math.min(size, HEADER_BYTES));
    await file.read(header, 0, header.length, 0);
    return parseGgufMetadata(header);
  } finally {
    await file.close();
  }
}

export function parseGgufMetadata(bytes: Buffer): Map<string, GgufValue> {
  if (bytes.toString('latin1', 0, 4) !== 'GGUF') throw new Error("Ce fichier n'est pas au format GGUF.");
  // Signature, version et nombre de tenseurs occupent les 16 premiers octets.
  let offset = 16;
  const advance = (length: number) => {
    const start = offset;
    offset += length;
    return start;
  };
  const length = () => Number(bytes.readBigUInt64LE(advance(8)));
  const text = () => {
    const size = length();
    const start = advance(size);
    if (offset > bytes.length) throw new RangeError('Métadonnées GGUF tronquées.');
    return bytes.toString('utf8', start, offset);
  };
  const value = (type: number): GgufValue => {
    switch (type) {
      case 0:
        return bytes.readUInt8(advance(1));
      case 1:
        return bytes.readInt8(advance(1));
      case 2:
        return bytes.readUInt16LE(advance(2));
      case 3:
        return bytes.readInt16LE(advance(2));
      case 4:
        return bytes.readUInt32LE(advance(4));
      case 5:
        return bytes.readInt32LE(advance(4));
      case 6:
        return bytes.readFloatLE(advance(4));
      case 7:
        return bytes.readUInt8(advance(1)) !== 0;
      case 8:
        return text();
      case 9: {
        const itemType = bytes.readUInt32LE(advance(4));
        const count = length();
        const items: GgufValue[] = [];
        for (let i = 0; i < count; i += 1) items.push(value(itemType));
        return items;
      }
      case 10:
        return bytes.readBigUInt64LE(advance(8));
      case 11:
        return bytes.readBigInt64LE(advance(8));
      case 12:
        return bytes.readDoubleLE(advance(8));
      default:
        throw new Error(`Type GGUF inconnu : ${type}`);
    }
  };
  const metadata = new Map<string, GgufValue>();
  const count = length();
  for (let i = 0; i < count; i += 1) {
    const key = text();
    metadata.set(key, value(bytes.readUInt32LE(advance(4))));
  }
  return metadata;
}
