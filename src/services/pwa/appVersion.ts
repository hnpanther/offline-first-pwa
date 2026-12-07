/**
 * The build this tablet is running, fixed when the app was built (`buildVersion` in
 * vite.config.ts). Sent with the backlog report, so «نشست‌های اپ موبایل» ("mobile app sessions")
 * in the panel shows which tablets still run an older build. Since a downloaded build waits for the
 * operator (issue P-14), the panel is the only place that question can be answered.
 */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'
