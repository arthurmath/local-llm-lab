#!/usr/bin/env node
// Faux `vllm serve` : mêmes options, mêmes routes, réponse enregistrée avec le vrai moteur.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const option = (name: string) => process.argv[process.argv.indexOf(name) + 1];

if (process.env.FAKE_VLLM === 'out-of-memory') {
  console.error('RuntimeError: KV commit probe: the machine paged memory out');
  process.exit(1);
}
console.log('INFO GPU KV cache size: 9,152 tokens');

const server = createServer((request, response) => {
  if (request.url === '/health') return void response.end();
  if (request.url === '/metrics') return void response.end('vllm:num_requests_running{engine="0"} 2.0\n');
  let body = '';
  request.on('data', (chunk: Buffer) => (body += chunk.toString()));
  request.on('end', () => {
    if (body.includes('refuse-moi')) {
      response.writeHead(400, { 'content-type': 'application/json' });
      return void response.end('{"error":{"message":"prompt trop long"}}');
    }
    if (body.includes('meurs')) {
      response.write('data: {"choices":[{"delta":{"content":"Bon"}}]}\n\n');
      return void setTimeout(() => process.exit(3), 50);
    }
    response.end(readFileSync(new URL('./vllm-ministral.sse.txt', import.meta.url)));
  });
});
server.listen(Number(option('--port')), '127.0.0.1');
