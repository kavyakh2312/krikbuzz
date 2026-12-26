import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** The page asks for its two typefaces straight away, so words are drawn once, in the right one. */
const preloadFonts = {
  name: 'preload-fonts',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler: (html, { bundle }) => Object.keys(bundle).filter((file) => /-latin-wght-normal[^/]*\.woff2$/.test(file))
      .map((file) => ({ tag: 'link', attrs: { rel: 'preload', href: `/${file}`, as: 'font', type: 'font/woff2', crossorigin: true }, injectTo: 'head' })),
  },
};

export default defineConfig({
  plugins: [react(), preloadFonts],
  build: { assetsInlineLimit: 0 },
  server: { proxy: { '/api': 'http://localhost:4000', '/ws': { target: 'ws://localhost:4000', ws: true } } },
});
