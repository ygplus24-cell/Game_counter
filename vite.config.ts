import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const distAssetsDir = path.resolve(distDir, 'assets');
          const distIndex = path.resolve(distDir, 'index.html');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distSrcAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distSrcAssets, {recursive: true, force: true});
          }
          if (fs.existsSync(distIndex)) {
            const html = fs.readFileSync(distIndex, 'utf8')
              .replace(/href="\/assets\/manifest-[^"]+\.json"/g, 'href="./manifest.json"')
              .replace(/href="\/assets\/icon-192-[^"]+\.png"/g, 'href="./icon-192.png"')
              .replace(/href="\/assets\/icon-512-[^"]+\.png"/g, 'href="./icon-512.png"');
            fs.writeFileSync(distIndex, html);
          }
          if (fs.existsSync(distAssetsDir)) {
            for (const entry of fs.readdirSync(distAssetsDir)) {
              if (/^(manifest-|icon-192-|icon-512-)/.test(entry)) {
                fs.rmSync(path.resolve(distAssetsDir, entry), {force: true});
              }
            }
          }
          const staticFiles = [
            'styles.css',
            'core.js',
            'db.js',
            'erp.js',
            'app.js',
            'sw.js',
            'manifest.json',
            'alarm.wav',
            'icon-192.png',
            'icon-512.png',
            'icon-maskable-512.png',
            'screenshot-mobile.png',
            'screenshot-wide.png',
          ];
          for (const file of staticFiles) {
            const srcFile = path.resolve(__dirname, file);
            if (fs.existsSync(srcFile) && fs.existsSync(distDir)) {
              fs.copyFileSync(srcFile, path.resolve(distDir, file));
            }
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
