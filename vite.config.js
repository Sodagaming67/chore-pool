import { defineConfig } from 'vite';

// Relative paths so the built app works on GitHub Pages (served from /chore-pool/).
// Dev server always uses the same port: saved data lives in the browser under this
// exact address, so a different port would look like an empty app.
export default defineConfig({
  base: './',
  server: { port: 5173, strictPort: true },
});
