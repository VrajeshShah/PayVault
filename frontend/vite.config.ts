import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';

function preserveGitkeep(): Plugin {
  return {
    name: 'preserve-gitkeep',
    closeBundle() {
      const gitkeepPath = fileURLToPath(new URL('./dist/.gitkeep', import.meta.url));
      mkdirSync(dirname(gitkeepPath), { recursive: true });
      if (!existsSync(gitkeepPath)) {
        writeFileSync(gitkeepPath, '');
      }
    }
  };
}

export default defineConfig({
  plugins: [tailwindcss(), svelte(), preserveGitkeep()],
  resolve: process.env.VITEST ? { conditions: ['browser'] } : undefined,
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  test: {
    environment: 'jsdom'
  }
});
