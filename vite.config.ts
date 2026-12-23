import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(() => {
  const useHttps = process.env.QUEST_HTTPS === '1';

  return {
    base: './',
    plugins: useHttps ? [basicSsl()] : [],
    server: {
      host: true,
      port: 5173,
      strictPort: false
    },
    build: {
      target: 'esnext',
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: {
            'three-vendor': ['three']
          }
        }
      }
    }
  };
});
