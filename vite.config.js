import { defineConfig, loadEnv } from 'vite';
import { readFileSync } from 'node:fs';

export default defineConfig(({ mode, command }) => {
  if (command !== 'serve') return {};
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  if (!env.VITE_AUTHORITY_HOST || !env.VITE_HTTPS_CERT || !env.VITE_HTTPS_KEY) {
    throw new Error('Configure the authority host and HTTPS certificate paths in .env');
  }
  const upstream = new URL(`https://${env.VITE_AUTHORITY_HOST}`);
  if (upstream.hostname !== env.VITE_AUTHORITY_HOST || upstream.port) {
    throw new Error('VITE_AUTHORITY_HOST must be a hostname without a port');
  }
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(env.VITE_TENANT_ID || '')) {
    throw new Error('VITE_TENANT_ID must be a tenant GUID');
  }
  return {
    server: {
      host: env.VITE_APP_HOST,
      port: 3000,
      strictPort: true,
      https: {
        cert: readFileSync(env.VITE_HTTPS_CERT),
        key: readFileSync(env.VITE_HTTPS_KEY),
      },
      proxy: {
        [`/credential-api/${env.VITE_TENANT_ID}/api/v1.0/me/methods`]: {
          target: upstream.origin,
          changeOrigin: true,
          rewrite: path => path.replace(/^\/credential-api/, ''),
        },
      },
    },
  };
});
