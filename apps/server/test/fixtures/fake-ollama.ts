#!/usr/bin/env node
// Faux `ollama serve` : réglé par les mêmes variables d'environnement que le vrai.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [host, port] = (process.env.OLLAMA_HOST ?? '').split(':');
console.log(`parallel=${process.env.OLLAMA_NUM_PARALLEL} kv=${process.env.OLLAMA_KV_CACHE_TYPE}`);

const server = createServer((request, response) => {
  if (request.url === '/api/version') return void response.end('{"version":"0.0.0"}');
  let body = '';
  request.on('data', (chunk: Buffer) => (body += chunk.toString()));
  request.on('end', () => {
    if (request.url === '/api/chat') {
      return void response.end(readFileSync(new URL('./ollama-ministral.ndjson', import.meta.url)));
    }
    response.end(
      body.includes('"raw":true') ? '{"response":"repris","done":true,"eval_count":1}\n' : '{"done":true}',
    );
  });
});
server.listen(Number(port), host);
