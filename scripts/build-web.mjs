#!/usr/bin/env node
/**
 * Builds the standalone Web / PWA version of SykosTracker into dist/web/
 * ready to deploy on Vercel (or any static host).
 */
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const r = (...p) => path.join(root, ...p);
const outDir = r('dist/web');
const alias = { '@shared': r('shared'), '@ext': r('extension'), '@dash': r('dashboard') };

const cfg = existsSync(r('sykos.config.json')) ? JSON.parse(await readFile(r('sykos.config.json'), 'utf8')) : {};
const proxyUrl = String(process.env.VITE_PROXY_URL ?? process.env.SYKOS_PROXY_URL ?? cfg.proxyUrl ?? '')
  .trim()
  .replace(/\/+$/, '');

const link = (name) => String(cfg[name] ?? '').trim();
const links = { twitter: link('twitter'), donate: link('donate') };

console.log(`› building web app (proxy=${proxyUrl || 'none'})`);

await rm(outDir, { recursive: true, force: true });

await build({
  root: r('dashboard'),
  base: '/',
  configFile: false,
  logLevel: 'warn',
  resolve: { alias },
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
    __SYKOS_PROXY_URL__: JSON.stringify(proxyUrl),
    __SYKOS_LINKS__: JSON.stringify(links),
  },
  plugins: [react()],
  build: {
    outDir,
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      input: r('dashboard/index.html'),
      output: { manualChunks: { recharts: ['recharts'] } },
    },
  },
});

await mkdir(path.join(outDir, 'icons'), { recursive: true });
await cp(r('extension/assets/icons'), path.join(outDir, 'icons'), { recursive: true });

const webManifest = {
  name: 'SykosTracker — FACEIT CS2 Stats',
  short_name: 'SykosTracker',
  description: 'CS2 stats on FACEIT: Player vs Player, match room analyzer, maps and history.',
  start_url: '/',
  display: 'standalone',
  background_color: '#07080a',
  theme_color: '#07080a',
  icons: [
    { src: '/icons/icon-48.png', sizes: '48x48', type: 'image/png' },
    { src: '/icons/icon-128.png', sizes: '128x128', type: 'image/png' },
  ],
};
await writeFile(path.join(outDir, 'manifest.webmanifest'), JSON.stringify(webManifest, null, 2));
console.log('✓ dist/web ready for Vercel');
