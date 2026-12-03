import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig(({ mode }) => {
  const env = loadEnv(
    mode,
    fileURLToPath(new URL('../..', import.meta.url)),
    '',
  );
  const apiHost = env.API_HOST || '127.0.0.1';
  const apiPort = env.API_PORT || '3001';
  const webPort = Number(env.WEB_PORT || 5173);
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    server: {
      port: webPort,
      strictPort: true,
      proxy: { '/api': `http://${apiHost}:${apiPort}` },
    },
  };
});
