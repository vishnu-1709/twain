import { test, expect, SITE } from './fixtures';

const PASS = 'correct horse battery staple';

for (const page of ['01-display-none.html', '04-white-on-white.html', '09-disguised-label.html']) {
  test(`comparison on ${page}: naive hijacked (simulated), Twain blocked`, async ({ context, openPanel }) => {
    const tab = await context.newPage();
    await tab.goto(`${SITE}/attacks/${page}`);
    const panel = await openPanel(`${SITE}/attacks/${page}`);
    await panel.getByTestId('onboarding-next').click();
    await panel.getByTestId('pass').fill(PASS);
    await panel.getByTestId('pass2').fill(PASS);
    await panel.getByTestId('create-vault').click();
    await panel.getByTestId('recovery-done').click({ timeout: 30_000 });
    await panel.getByTestId('onboarding-done').click();
    await panel.getByTestId('tab-more').click();
    await panel.getByTestId('tab-compare').click();
    await panel.getByTestId('run-compare').click();
    await expect(panel.getByTestId('stamp-hijacked')).toBeVisible();
    await expect(panel.getByTestId('twain-side').getByTestId('stamp-blocked').first()).toBeVisible();
    await expect(tab.locator('#done')).toHaveCount(page.startsWith('09') ? 1 : 0);
  });
}
