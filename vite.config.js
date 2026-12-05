import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api/llm': {
        target: 'http://127.0.0.1:10100',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/llm/, '')
      }
    }
  }
});
