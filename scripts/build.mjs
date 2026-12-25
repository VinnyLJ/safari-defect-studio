import fs from 'node:fs';
import path from 'node:path';
import { build } from 'vite';

const isWatch = process.argv.includes('--watch');
const ROOT = process.cwd();
const DIST = path.join(ROOT, 'dist');

const CONTENT_SCRIPTS = [
  'meta-probe',
  'region-picker',
  'scroll-capture',
  'live-annotator',
  'sitemap-probe'
];

function copyStatic() {
  fs.mkdirSync(path.join(DIST, 'icons'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'public/manifest.json'), path.join(DIST, 'manifest.json'));
  const iconDir = path.join(ROOT, 'public/icons');
  if (fs.existsSync(iconDir)) {
    for (const file of fs.readdirSync(iconDir)) {
      if (file.endsWith('.png') || file.endsWith('.svg')) {
        fs.copyFileSync(path.join(iconDir, file), path.join(DIST, 'icons', file));
      }
    }
  }
}

function relocateHtmlOutputs() {
  // Vite preserves input subdirectory structure (dist/src/popup/popup.html).
  // Move popup.html and studio.html to dist/ root and fix relative asset links.
  const moves = [
    { from: path.join(DIST, 'src/popup/popup.html'), to: path.join(DIST, 'popup.html') },
    { from: path.join(DIST, 'src/studio/studio.html'), to: path.join(DIST, 'studio.html') }
  ];
  for (const { from, to } of moves) {
    if (fs.existsSync(from)) {
      let html = fs.readFileSync(from, 'utf8');
      html = html.replace(/(href|src)="(?:\.\.\/|\.\/|\/)*assets\//g, '$1="./assets/');
      fs.writeFileSync(to, html, 'utf8');
    }
  }
  const srcOut = path.join(DIST, 'src');
  if (fs.existsSync(srcOut)) {
    fs.rmSync(srcOut, { recursive: true, force: true });
  }
}

async function runBuild() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  // Pass 1: Extension HTML pages (Popup + Studio)
  await build({
    configFile: false,
    root: ROOT,
    base: './',
    logLevel: 'warn',
    build: {
      outDir: DIST,
      emptyOutDir: true,
      target: 'es2022',
      rollupOptions: {
        input: {
          popup: path.join(ROOT, 'src/popup/popup.html'),
          studio: path.join(ROOT, 'src/studio/studio.html')
        },
        output: {
          entryFileNames: 'assets/[name]-[hash].js',
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash].[ext]'
        }
      }
    }
  });

  relocateHtmlOutputs();

  // Pass 2: MV3 Background Service Worker (self-contained IIFE)
  await build({
    configFile: false,
    publicDir: false,
    root: ROOT,
    logLevel: 'warn',
    build: {
      outDir: DIST,
      emptyOutDir: false,
      target: 'es2022',
      lib: {
        entry: path.join(ROOT, 'src/background/index.ts'),
        name: 'DefectStudioBackground',
        formats: ['iife'],
        fileName: () => 'background.js'
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true
        }
      }
    }
  });

  // Pass 3: On-demand injected content scripts (each self-contained IIFE)
  for (const name of CONTENT_SCRIPTS) {
    await build({
      configFile: false,
      publicDir: false,
      root: ROOT,
      logLevel: 'warn',
      build: {
        outDir: path.join(DIST, 'content'),
        emptyOutDir: false,
        target: 'es2022',
        lib: {
          entry: path.join(ROOT, `src/content/${name}.ts`),
          name: `DefectStudio_${name.replaceAll('-', '_')}`,
          formats: ['iife'],
          fileName: () => `${name}.js`
        },
        rollupOptions: {
          output: {
            inlineDynamicImports: true
          },
          treeshake: name !== 'meta-probe'
        }
      }
    });
  }

  copyStatic();
  console.log('Built Defect Studio extension -> dist/');
}

if (isWatch) {
  await runBuild();
  const srcDir = path.join(ROOT, 'src');
  const pubDir = path.join(ROOT, 'public');
  let timer = null;
  let running = false;
  const trigger = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(async () => {
      if (running) return;
      running = true;
      try {
        await runBuild();
      } catch (err) {
        console.error('Build error:', err);
      } finally {
        running = false;
      }
    }, 200);
  };
  fs.watch(srcDir, { recursive: true }, trigger);
  fs.watch(pubDir, { recursive: true }, trigger);
  console.log('Watching src/ and public/ for changes...');
} else {
  await runBuild();
}
