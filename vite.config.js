import { SOCKET_PATH } from './shared/protocol.js';
import { defineConfig } from 'vite';
export default defineConfig({
  server: {
    host: '0.0.0.0', port: 5173, strictPort: true,
    // Keep Vite's built-in deny rules as well as the entire private volume.
    // Public packages are downloaded exclusively through the game API.
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/server/data/**'] },
    watch: { ignored: ['**/server/data/**'] },
    proxy: {
      [SOCKET_PATH]: { target: 'ws://127.0.0.1:3001', ws: true },
      '/api': { target: 'http://127.0.0.1:3001' }
    }
  },
  build: { chunkSizeWarningLimit: 650, rollupOptions: { output: { manualChunks: { three: ['three'] } } } }
});
