export class ApiError extends Error {
  override name = 'ApiError';
}

async function failure(response: Response): Promise<ApiError> {
  const text = await response.text();
  try {
    const { message } = JSON.parse(text) as { message?: string };
    if (message) return new ApiError(message);
  } catch {
    // Réponse qui ne vient pas de l'app, un proxy par exemple : on garde le code HTTP.
  }
  return new ApiError(`Le serveur a répondu ${response.status}. Vérifie qu'il est démarré.`);
}

async function request(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError('Le serveur ne répond pas. Vérifie que la commande npm start tourne toujours.');
  }
  if (!response.ok) throw await failure(response);
  return response;
}

const post = (body: unknown, signal?: AbortSignal): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
  ...(signal ? { signal } : {}),
});

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await (await request(path, signal ? { signal } : {})).json()) as T;
}

export async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return (await (await request(path, post(body, signal))).json()) as T;
}

export async function remove(path: string): Promise<void> {
  await request(path, { method: 'DELETE' });
}

/** Lit un flux NDJSON : un événement par ligne. Sans `body`, la requête part en GET. */
export async function* streamEvents<T>(path: string, signal: AbortSignal, body?: unknown): AsyncGenerator<T> {
  const response = await request(path, body === undefined ? { signal } : post(body, signal));
  if (!response.body) return;
  for await (const line of readLines(response.body)) yield JSON.parse(line) as T;
}

export async function* readLines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  // Un lecteur explicite plutôt que `for await` sur le flux, que Safari ne sait pas encore faire.
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');
      for (const line of lines) if (line.trim()) yield line;
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
