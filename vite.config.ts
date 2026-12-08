import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import fs from 'fs'

function loadMkcertHttps(certDir: string) {
  const certFile = path.join(certDir, 'cert.pem')
  const keyFile = path.join(certDir, 'key.pem')
  if (!fs.existsSync(certFile) || !fs.existsSync(keyFile)) return null
  return {
    cert: fs.readFileSync(certFile),
    key: fs.readFileSync(keyFile)
  }
}

/**
 * Refuses a mobile production build that has no server address, or a cleartext one.
 *
 * <h2>Why this has to fail the build</h2>
 *
 * `.env.mobile` is gitignored — it holds one site's address — so a fresh clone does not have it.
 * Without it `VITE_SERVER_URL` is simply undefined, and the packaged app falls back to
 * `http://localhost:8081` (`services/settings/deliveryServerUrl.ts`). The browser delivery no
 * longer reads this value — it talks to its own origin — but the same `dist/` is what goes into
 * the APK, so the gate stays. Nothing about that is loud: the build
 * succeeds, `dist/` looks right, the APK installs and opens, and the failure surfaces to an
 * operator holding a tablet against a pipe as «ارتباط با سرور برقرار نشد» — indistinguishable from
 * the network being down, and a long way to trace back to a missing file on the build machine.
 *
 * <h2>And why `http://` is refused too, not warned about</h2>
 *
 * It cannot work, in either delivery:
 *
 * <ul>
 *   <li>The APK's `network_security_config.xml` sets `cleartextTrafficPermitted="false"`, so every
 *       request is blocked before it leaves the device — localhost included.</li>
 *   <li>`getUserMedia` needs a secure context, so camera and microphone die silently in the
 *       browser build.</li>
 * </ul>
 *
 * Only the production build is gated. `dev:mobile` and `preview:mobile` are left alone: they serve
 * a developer at a desk who may well be pointing somewhere odd on purpose, and neither produces an
 * artefact that reaches a tablet.
 */
function assertMobileServerUrl(serverUrl: string | undefined): void {
  const fix =
    'Set it in .env.mobile (gitignored, one per site):\n\n' +
    '    cp .env.mobile.example .env.mobile\n\n' +
    'then put the address the tablets actually open — the nginx origin, never the Spring\n' +
    'host/port. See docs/apk.md section 4 and README "Production Deployment".'

  if (!serverUrl) {
    console.error(
      '\n[mobile] VITE_SERVER_URL is not set, so this build would ship pointing at\n' +
      "         http://localhost:8081 — the APK's fallback in services/settings/deliveryServerUrl.ts.\n\n" +
      '         It would build, install and open, and then fail every request with\n' +
      '         «ارتباط با سرور برقرار نشد», which looks exactly like a dead network.\n\n' +
      fix + '\n'
    )
    process.exit(1)
  }

  if (!serverUrl.startsWith('https://')) {
    console.error(
      `\n[mobile] VITE_SERVER_URL must be https. Got: ${serverUrl}\n\n` +
      '         Cleartext cannot work in either delivery: the APK blocks it outright\n' +
      '         (network_security_config.xml, cleartextTrafficPermitted="false"), and\n' +
      '         getUserMedia needs a secure context, so camera and microphone fail silently\n' +
      '         in the browser.\n\n' +
      fix + '\n'
    )
    process.exit(1)
  }
}

/**
 * The name of this build: `VITE_APP_VERSION` when the release sets it (for example the image tag),
 * otherwise the package version and the UTC build minute, `1.0.0+20261207.0412`. Only the characters
 * the server stores are kept (`[A-Za-z0-9._+:-]`, at most 64).
 */
function buildVersion(explicit: string | undefined): string {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')) as { version: string }
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13).replace('T', '.')
  const raw = explicit?.trim() || `${pkg.version}+${stamp}`
  return raw.replace(/[^A-Za-z0-9._+:-]/g, '-').slice(0, 64)
}

export default defineConfig(({ mode, command }) => {
  const mobileDev = mode === 'mobile'
  const certDir = path.resolve(__dirname, 'certs')
  const mkcertHttps = loadMkcertHttps(certDir)
  const useTrustedCert = mkcertHttps != null

  // Only the production build — see the note on assertMobileServerUrl for why dev and preview
  // are deliberately left alone.
  if (command === 'build' && mobileDev) {
    assertMobileServerUrl(loadEnv(mode, __dirname, 'VITE_').VITE_SERVER_URL)
  }

  if (mobileDev) {
    if (useTrustedCert) {
      console.log('\n[mobile] HTTPS: mkcert (certs/cert.pem)\n')
    } else {
      console.warn(
        '\n[mobile] WARNING: No certs/cert.pem — run: npm run setup:mkcert\n'
      )
    }
    if (process.argv.includes('dev')) {
      console.warn(
        '[mobile] Dev server (5173) is NOT reliable offline after PWA install.\n' +
          '         For offline: npm run build:mobile && npm run preview:mobile (port 4173)\n'
      )
    }
  }

  return {
    // The build this tablet runs, reported to the panel with the backlog (PWA issue P-14).
    define: { __APP_VERSION__: JSON.stringify(buildVersion(loadEnv(mode, __dirname, 'VITE_').VITE_APP_VERSION)) },
    plugins: [
      ...(mobileDev && !useTrustedCert ? [basicSsl()] : []),
      react(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: ['favicon.svg', 'icons/icon.svg', 'icons/icon-maskable.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'],
        manifest: {
          name: 'Mobile-First Field Data Collection System',
          short_name: 'MFDCS',
          description: 'اپلیکیشن ثبت داده‌های میدانی با پشتیبانی آفلاین',
          theme_color: '#1976d2',
          background_color: '#ffffff',
          display: 'standalone',
          orientation: 'any',
          lang: 'fa',
          dir: 'rtl',
          start_url: '/',
          scope: '/',
          id: '/',
          // `any` and `maskable` are deliberately DIFFERENT files. Android applies its
          // own mask (circle / squircle / teardrop) and crops everything outside the
          // central 80% safe zone, so an icon whose artwork reaches the edges gets its
          // corners eaten. icon-maskable-512.png carries the same artwork scaled into
          // that safe zone with the brand colour bleeding to all four edges.
          // Regenerate both with `npm run icons` after editing public/icons/*.svg.
          icons: [
            {
              src: 'icons/icon-192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'icons/icon-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: 'icons/icon-maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable'
            }
          ]
        },
        workbox: {
          // `wasm` is the scanner's decoder (`services/scan/zxingModule.ts`), and it is NOT
          // optional. Leave it out and every chunk, font and icon is precached while the one file
          // QR and barcode reading cannot run without is skipped — so scanning works at the desk
          // and dies the moment the tablet leaves Wi-Fi, which is where it spends its life. That
          // is the exact bug the bundled decoder replaced, reintroduced one glob at a time.
          //
          // The reference-document viewer's pdf.js module and worker (backend V60) are `js` too
          // (the worker is renamed from `.mjs` below), precached so the two always come from the
          // same build. The data files pdf.js fetches only for some PDFs — character maps,
          // standard fonts, its image decoders and colour profiles, 3 MB under vendor/pdfjs/ —
          // are left out: the viewer only works online, and they are fetched from the app's own
          // origin when a document needs them.
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,webmanifest,wasm}'],
          globIgnores: ['vendor/pdfjs/**'],
          // Workbox's default ceiling is 2 MiB, and a file over it is dropped from the precache
          // **silently**. `zxing_reader.wasm` is 925 KB today — comfortable, but it is by far the
          // largest asset here, and a future ZXing release could cross that line with no warning
          // and no symptom until a tablet is offline. Raised deliberately, for that one file.
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//],
          cleanupOutdatedCaches: true,
          clientsClaim: false,
          skipWaiting: false
        },
        devOptions: {
          enabled: mobileDev,
          navigateFallback: '/index.html'
        }
      })
    ],
    build: {
      rollupOptions: {
        output: {
          // The pdf.js worker ships as `.mjs`, and nothing that serves this build maps that
          // extension: nginx's mime.types sends it as application/octet-stream, which a module
          // worker refuses outright, so the reference-document viewer would fail on every
          // installation while working under `vite dev`. Emitted as `.js` instead, the one
          // extension every server — nginx, the APK's asset loader, Tomcat — already gets right.
          assetFileNames: asset =>
            asset.names?.some(name => name.endsWith('.mjs'))
              ? 'assets/[name]-[hash].js'
              : 'assets/[name]-[hash][extname]',
          manualChunks: {
            'vendor-react': ['react', 'react-dom', 'react-router-dom'],
            'vendor-mui': [
              '@mui/material',
              '@mui/icons-material',
              '@emotion/react',
              '@emotion/styled',
              '@emotion/cache'
            ],
            'vendor-storage': ['dexie', 'zustand'],
            // `zod` was removed: it was a direct dependency that no app file imported, and it
            // carried GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized constrained
            // collections). Deleting it fixed the advisory outright rather than by upgrading
            // across a major version for code that did not exist.
            'vendor-forms': ['react-hook-form', '@hookform/resolvers']
          }
        }
      }
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src')
      }
    },
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts']
    },
    server: {
      host: '0.0.0.0',
      port: 5173,
      ...(mobileDev
        ? {
            https: mkcertHttps ?? true,
            proxy: {
              '/api': {
                target: 'http://127.0.0.1:8081',
                changeOrigin: true
              }
            }
          }
        : {})
    },
    // `vite preview` serves a production bundle, and in a browser a production bundle talks to its
    // own origin's `/api` (services/settings/deliveryServerUrl.ts) — exactly as it does behind
    // nginx. So the preview proxies `/api` in every mode, not only `--mode mobile`; without it a
    // plain `npm run preview` would send every request to a server with no API.
    preview: {
      host: '0.0.0.0',
      port: 4173,
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8081',
          changeOrigin: true
        }
      },
      ...(mobileDev ? { https: mkcertHttps ?? true } : {})
    }
  }
})
