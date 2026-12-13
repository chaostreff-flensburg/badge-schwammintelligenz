import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import UnoCSS from 'unocss/vite';
import { defineConfig } from 'vite';
import type { UserConfig } from 'vite';

import { firmwareChangelog } from './plugins/firmwareChangelog';

const projectRoot: string = fileURLToPath(new URL('.', import.meta.url));

const config: UserConfig = defineConfig({
  base: '/',
  appType: 'mpa',
  plugins: [UnoCSS(), firmwareChangelog(resolve(projectRoot, '../firmware'))],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    rolldownOptions: {
      input: {
        index: resolve(projectRoot, 'index.html'),
        code: resolve(projectRoot, 'code.html'),
        notFound: resolve(projectRoot, '404.html'),
        bon: resolve(projectRoot, 'bon.html'),
      },
    },
  },
});

export default config;
