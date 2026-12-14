import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { main: 'src/server/main.ts', cli: 'src/cli/index.ts' },
  outDir: 'dist/server',
  format: ['esm'],
  target: 'node24',
  platform: 'node',
  sourcemap: true,
  clean: true,
  splitting: false,
  // Dependencies stay in node_modules (shipped in the release artefact); only our code is bundled.
  skipNodeModulesBundle: true,
});
