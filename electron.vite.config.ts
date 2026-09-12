import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

function getBuildCommit(): string {
  try {
    return (
      execFileSync('git', ['-c', `safe.directory=${process.cwd()}`, 'rev-parse', 'HEAD'], {
        encoding: 'utf8',
      }).trim() || 'unknown'
    );
  } catch {
    return 'unknown';
  }
}

const buildCommit = getBuildCommit();

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    define: {
      __VOICY_BUILD_COMMIT__: JSON.stringify(buildCommit),
    },
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/main/index.ts'),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: resolve(__dirname, 'src/preload/index.ts'),
        output: {
          format: 'cjs',
          entryFileNames: '[name].js',
        },
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    base: './',
    plugins: [react()],
  },
});
