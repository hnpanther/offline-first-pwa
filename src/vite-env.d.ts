/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_SERVER_URL?: string
  /** Optional release name; see `buildVersion` in vite.config.ts. */
  readonly VITE_APP_VERSION?: string
}

/** This build's name, fixed at build time by vite.config.ts. */
declare const __APP_VERSION__: string

interface ImportMeta {
  readonly env: ImportMetaEnv
}
