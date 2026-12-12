import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

const web = fileURLToPath(new URL('../../web', import.meta.url));

// Liest die Meta-Tags direkt aus web/*.html und liefert web/public aus,
// damit og:image schon vor dem Deploy lokal angezeigt wird.
export default defineConfig({
  publicDir: `${web}/public`,
  server: { fs: { allow: ['.', web] } },
});
