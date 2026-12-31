import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Keep the development proxy aligned with the port used to run Django.
// This lab was most recently started with: python manage.py runserver 8000
// Override in frontend/.env if Django runs on 8100 or another port.
export default defineConfig(({ mode }) => {
  // Vite loads .env after evaluating the config, so loadEnv is required here.
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const target = (process.env.VITE_PROXY_TARGET || env.VITE_PROXY_TARGET || 'http://127.0.0.1:8000').trim();

  if (!/^https?:\/\/[^\s/]+(?::\d+)?\/?$/.test(target)) {
    throw new Error('VITE_PROXY_TARGET must be a backend origin such as http://127.0.0.1:8000');
  }

  return {
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      port: 5174,
      strictPort: true,
      proxy: {
        '/api': {
          target,
          changeOrigin: true,
          configure(proxy) {
            proxy.on('error', (error, request) => {
              console.error(
                `[GIS Automation] API proxy failed: ${request.method} ${request.url} -> ${target} (${error.code || error.message}). ` +
                'Check the Django port and backend terminal output.',
              );
            });
          },
        },
        // NEW: forward map tile requests to GeoServer
        '/geoserver': {
          target: 'http://localhost:8080',
          changeOrigin: true,
        },
      },
    },
  };
});
