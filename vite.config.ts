import { defineConfig } from "vite";

// Relative base so the built site works both from a GitHub Pages project
// subpath (https://user.github.io/repo/) and when opened directly from disk.
export default defineConfig({
  base: "./",
});
