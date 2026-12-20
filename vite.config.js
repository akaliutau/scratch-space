import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The local preview uses the real lifecycle and a memory-only Jira adapter.
export default defineConfig({
  root: 'ui',
  base: './',
  plugins: [react(), {
    name: 'local-jira',
    apply: 'serve',
    async configureServer(server) {
      const { preview } = await import('./test/preview.js');
      server.middlewares.use('/__preview', preview);
    },
  }],
  server: { fs: { allow: ['.'] } },
});
