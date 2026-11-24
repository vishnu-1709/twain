import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };
import keyFile from './manifest.key.json' with { type: 'json' };

/**
 * Host access:
 * - Gmail and the demo site get the content script automatically.
 * - Any other site is requested at runtime, per site (optional <all_urls>).
 * - localhost:4173 is the local demo site used by `npm run site:dev` and e2e.
 */
export function buildManifest(demoOrigin: string) {
  const demoHost = demoOrigin ? `${demoOrigin.replace(/\/$/, '')}/*` : null;
  const hosts = [
    'https://mail.google.com/*',
    'http://localhost:4173/*',
    'http://127.0.0.1:4173/*',
    ...(demoHost ? [demoHost] : []),
  ];
  return defineManifest({
    manifest_version: 3,
    name: 'Twain',
    description: 'Device and cloud work together. Your secrets never meet the cloud.',
    version: pkg.version,
    // Public key only: keeps the extension ID stable when loaded unpacked.
    key: keyFile.key,
    minimum_chrome_version: '139',
    icons: { 16: 'icons/16.png', 48: 'icons/48.png', 128: 'icons/128.png' },
    action: { default_title: 'Open Twain' },
    side_panel: { default_path: 'src/sidepanel/index.html' },
    background: { service_worker: 'src/background/index.ts', type: 'module' },
    permissions: ['sidePanel', 'storage', 'activeTab', 'scripting', 'identity', 'alarms'],
    host_permissions: hosts,
    optional_host_permissions: ['<all_urls>'],
    content_scripts: [
      {
        matches: hosts,
        js: ['src/content/main.ts'],
        run_at: 'document_idle',
        all_frames: false,
      },
    ],
    commands: {
      _execute_action: {
        suggested_key: { default: 'Alt+Shift+T' },
        description: 'Open Twain',
      },
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self'",
    },
  });
}
