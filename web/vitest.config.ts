import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  define: { __WEB_VERSION__: JSON.stringify('test') },
  test: {
    environment: 'happy-dom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // Threads : les workers « forks » expirent au démarrage sur les machines lentes (Windows + antivirus).
    pool: 'threads',
  },
});
