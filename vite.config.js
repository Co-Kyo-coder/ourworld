import { SOCKET_PATH } from './shared/protocol.js';
import { buildViewer } from './server/creator-view.js';
import { defineConfig } from 'vite';
export default defineConfig({
  plugins:[{
    name:'offline-creator-view',apply:'build',
    async generateBundle(){
      this.emitFile({type:'asset',fileName:'creator-view.js',source:await buildViewer(process.cwd())});
    }
  }],
  server: {
    host: '0.0.0.0', port: 5173, strictPort: true,
    // Keep Vite's built-in deny rules as well as the entire private volume.
    // Public packages are downloaded exclusively through the game API.
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/server/data/**', '**/docs/creator-kit/*.zip'] },
    watch: { ignored: ['**/server/data/**'] },
    proxy: {
      [SOCKET_PATH]: { target: 'ws://127.0.0.1:3001', ws: true },
      '/api': { target: 'http://127.0.0.1:3001' }
    }
  },
  build: { chunkSizeWarningLimit: 650, rollupOptions: { input:['index.html','admin.html'],output: { manualChunks: { three: ['three'] } } } }
});
