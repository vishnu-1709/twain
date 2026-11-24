import { test as base, chromium, type BrowserContext, type Page } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const distPath = resolve(dirname(fileURLToPath(import.meta.url)), '../../dist');
export const SITE = 'http://localhost:4173';

export const test = base.extend<{ context: BrowserContext; extensionId: string; openPanel: (target?: string) => Promise<Page> }>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      args: [`--disable-extensions-except=${distPath}`, `--load-extension=${distPath}`],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await use(new URL(sw.url()).host);
  },
  openPanel: async ({ context, extensionId }, use) => {
    await use(async (target?: string) => {
      const page = await context.newPage();
      const q = target ? `?target=${encodeURIComponent(target)}` : '';
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html${q}`);
      return page;
    });
  },
});

export const expect = test.expect;
