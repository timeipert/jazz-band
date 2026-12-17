import { defineConfig } from "vite";

// Relative asset paths, so the built page works below any path, for example on
// GitHub Pages at https://<account>.github.io/<repository>/.
export default defineConfig({ base: "./" });
