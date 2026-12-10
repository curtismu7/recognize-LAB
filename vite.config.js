import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()], root: 'web', base: './',
  build: { outDir: '../dist', emptyOutDir: true },
  define: { __LAB_VERSION__: JSON.stringify('0.1.0') },
  // Dev only: 7853 belongs to graphql-field-access-LAB's registered Docker runtime.
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': 'http://127.0.0.1:7852' } },
  test: {
    environment: 'jsdom', setupFiles: './test-setup.js', testTimeout: 15000,
    projects: [
      { extends: true, test: { name: 'lab', include: ['src/**/*.test.{js,jsx}', 'test/**/*.test.{js,jsx}'], exclude: ['src/agent-run/**', 'src/evidence/**'] } },
      // Vendored agent-run and evidence suites read fixtures relative to web/.
      { extends: true, test: { name: 'agent-run', include: ['src/agent-run/**/*.test.{js,jsx}', 'src/evidence/**/*.test.{js,jsx}'], pool: 'forks', setupFiles: ['./test-setup.js', './test-cwd.js'] } },
    ],
  },
});
