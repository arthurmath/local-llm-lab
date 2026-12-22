import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:4300' } },
  // KaTeX et le rendu Markdown pèsent lourd, mais l'app est servie depuis la machine : inutile de découper.
  build: { chunkSizeWarningLimit: 1500 },
});
