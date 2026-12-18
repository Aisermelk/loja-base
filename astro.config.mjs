import cloudflare from '@astrojs/cloudflare';
import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'server',
  session: false,
  adapter: cloudflare({ imageService: 'passthrough', remoteBindings: false, inspectorPort: false }),
  devToolbar: { enabled: false },
  server: { host: '127.0.0.1' },
});
