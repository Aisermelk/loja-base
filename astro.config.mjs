import cloudflare from '@astrojs/cloudflare';
import { defineConfig } from 'astro/config';

// WRANGLER_CONFIG escolhe outro arquivo do Wrangler (ex.: wrangler.ezerloja.jsonc) sem mexer no padrão.
// INLINE_ASSETS=1 embute CSS e JS no HTML, para publicar de ambientes que não enviam os arquivos estáticos.
const inline = process.env.INLINE_ASSETS === '1';

export default defineConfig({
  output: 'server',
  session: false,
  adapter: cloudflare({
    imageService: 'passthrough', remoteBindings: false, inspectorPort: false,
    ...(process.env.WRANGLER_CONFIG ? { configPath: process.env.WRANGLER_CONFIG } : {}),
  }),
  devToolbar: { enabled: false },
  server: { host: '127.0.0.1' },
  ...(inline ? { build: { inlineStylesheets: 'always' }, vite: { build: { assetsInlineLimit: 262144 } } } : {}),
});
