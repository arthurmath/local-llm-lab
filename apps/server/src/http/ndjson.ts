import { Readable } from 'node:stream';
import type { FastifyReply } from 'fastify';

/** Envoie un flux d'événements, un objet JSON par ligne, et prévient le générateur si le client s'en va. */
export function sendEvents<T>(
  reply: FastifyReply,
  events: (signal: AbortSignal) => AsyncIterable<T>,
): FastifyReply {
  const abort = new AbortController();
  reply.raw.once('close', () => {
    if (!reply.raw.writableFinished) abort.abort();
  });
  async function* lines(): AsyncGenerator<string> {
    for await (const event of events(abort.signal)) yield `${JSON.stringify(event)}\n`;
  }
  return reply
    .header('content-type', 'application/x-ndjson; charset=utf-8')
    .header('cache-control', 'no-store')
    .send(Readable.from(lines()));
}
