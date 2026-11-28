import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const agentTarget = process.env.AGENT_PROXY_TARGET ?? 'http://127.0.0.1:8000';
const localServer = {
  host: '127.0.0.1',
  port: 3000,
  strictPort: true,
  proxy: {
    '/api': {
      target: agentTarget,
      changeOrigin: false,
    },
  },
};

export default defineConfig({
  plugins: [react()],
  server: localServer,
  preview: localServer,
});
