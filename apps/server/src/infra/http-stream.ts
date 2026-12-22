import { AppError } from '../entities/errors.ts';

/** POST JSON dont la réponse arrive en flux. Les erreurs HTTP du moteur remontent avec son propre message. */
export async function postStream(
  url: string,
  body: unknown,
  signal: AbortSignal,
): Promise<AsyncIterable<string>> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  }).catch((error: unknown) => rethrow(error, signal));
  if (!response.ok || !response.body) {
    throw new AppError(
      `Le moteur a refusé la requête (${response.status}) : ${await readError(response)}`,
      502,
    );
  }
  return lines(response.body, signal);
}

/** `fetch` dit seulement « terminated » ou « fetch failed » quand le moteur disparaît en cours de route. */
function rethrow(error: unknown, signal: AbortSignal): never {
  if (signal.aborted) throw error;
  throw new AppError('Le moteur s’est arrêté avant la fin de la réponse.', 502, { cause: error });
}

export async function readError(response: Response): Promise<string> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { error?: string | { message?: string }; message?: string };
    const error = typeof parsed.error === 'object' ? parsed.error.message : parsed.error;
    return error ?? parsed.message ?? text;
  } catch {
    return text.slice(0, 500);
  }
}

async function* lines(body: ReadableStream<Uint8Array>, signal: AbortSignal): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read().catch((error: unknown) => rethrow(error, signal));
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split('\n');
      buffer = parts.pop() ?? '';
      for (const line of parts) if (line.trim()) yield line.trim();
    }
  } finally {
    // Ferme la connexion si l'appelant s'arrête avant la fin : le moteur cesse alors de générer.
    await reader.cancel().catch(() => undefined);
  }
  if (buffer.trim()) yield buffer.trim();
}
