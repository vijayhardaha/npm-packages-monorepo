/**
 * ========================================================================
 * Vite Configuration — annotate-returns CLI
 * ========================================================================
 * Builds the CLI and library as a Node.js ESM bundle for distribution.
 * Docs:    https://vitejs.dev/config/
 * ========================================================================
 */

import { builtinModules } from 'module';
import { resolve } from 'node:path';

import { defineConfig } from 'vite';

export default defineConfig({
  // Shorthand for src/ imports
  resolve: { alias: { '@': resolve('.', 'src') } },

  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    minify: false,
    target: 'node18',
    ssr: true,

    // CLI entry point — produces dist/cli.js
    lib: { entry: resolve('.', 'src/bin/cli.ts'), name: 'annotate-returns', fileName: 'cli', formats: ['es'] },

    rollupOptions: {
      external: [
        ...builtinModules,
        ...builtinModules.map((m) => `node:${m}`),
        'commander',
        'ts-morph',
        'ora',
        'chalk',
        'log-symbols',
      ],
      output: { preserveModules: false, entryFileNames: '[name].js' },
    },
  },
});
