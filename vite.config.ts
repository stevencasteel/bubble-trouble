/**
 * Vite config. `base: './'` keeps every asset URL relative, so the same
 * dist/ works under any subpath, e.g. https://<user>.github.io/bubble-trouble/.
 * It needs an HTTP server (GitHub Pages, `npm run preview`, any static
 * server): opening dist/index.html via file:// does NOT work, because
 * browsers block module scripts and fetch() over file:// (CORS).
 * No CDN, no network requests at runtime.
 */
import { defineConfig, type Plugin } from 'vite';

/**
 * Share cards (Open Graph / Twitter) need ABSOLUTE image URLs. index.html
 * writes them as `%SITE_URL%assets/...`; this fills in SITE_URL (the deployed
 * site root, e.g. https://user.github.io/bubble-trouble/, set by the Pages
 * workflow). Without SITE_URL the tags fall back to relative paths and the
 * og:url tag is dropped.
 */
function siteUrl(): Plugin {
  const raw = (process.env.SITE_URL ?? '').trim();
  const url = raw ? raw.replace(/\/?$/, '/') : '';
  return {
    name: 'cdd-site-url',
    // 'pre': before Vite's own %ENV% replacement, which would warn about an unknown variable.
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        if (!url) html = html.replace(/^\s*<meta property="og:url" content="%SITE_URL%" \/>\n/m, '');
        return html.replaceAll('%SITE_URL%', url || './');
      },
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [siteUrl()],
  build: {
    target: 'es2022',
    outDir: 'dist',
    // Keep bundler output apart from the copied public/assets/ folder.
    assetsDir: 'app',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2000,
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
  },
});
