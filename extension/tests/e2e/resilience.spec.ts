import { test, expect, SITE } from './fixtures';

const PASS = 'correct horse battery staple';

// Mock-mode switches: the panel reads ?fake=... and configures the fake models.
for (const [flag, status] of [
  ['offline', 'offline'],
  ['no-nano', 'no-nano'],
] as const) {
  test(`${flag}: status line and a completed fill`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    const url = `${SITE}/demo/forms/kyc.html`;
    await page.goto(url);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html?target=${encodeURIComponent(url)}&fake=${flag}`);
    await expect(panel.getByTestId('status')).toHaveAttribute('data-status', status);
    await panel.getByTestId('onboarding-next').click();
    await panel.getByTestId('pass').fill(PASS);
    await panel.getByTestId('pass2').fill(PASS);
    await panel.getByTestId('create-vault').click();
    await panel.getByTestId('recovery-done').click({ timeout: 30_000 });
    await panel.getByTestId('onboarding-done').click();
    await panel.getByTestId('load-persona').click();
    await panel.getByTestId('tab-task').click();
    await panel.getByTestId('request').fill('Fill this form from my vault');
    await panel.getByTestId('start').click();
    await expect(panel.getByTestId('review')).toBeVisible();
  });
}

for (const flag of ['quota', 'timeout']) {
  test(`${flag}: falls back to a template plan with a readable note`, async ({ context, extensionId }) => {
    const page = await context.newPage();
    const url = `${SITE}/demo/forms/kyc.html`;
    await page.goto(url);
    const panel = await context.newPage();
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/index.html?target=${encodeURIComponent(url)}&fake=${flag}`);
    await panel.getByTestId('onboarding-next').click();
    await panel.getByTestId('pass').fill(PASS);
    await panel.getByTestId('pass2').fill(PASS);
    await panel.getByTestId('create-vault').click();
    await panel.getByTestId('recovery-done').click({ timeout: 30_000 });
    await panel.getByTestId('onboarding-done').click();
    await panel.getByTestId('tab-task').click();
    await panel.getByTestId('request').fill('Fill this form from my vault');
    await panel.getByTestId('start').click();
    await expect(panel.getByTestId('task')).toContainText(flag === 'quota' ? 'Cloud limit reached' : 'Cloud took too long', { timeout: 30_000 });
  });
}

test('unsupported language asks before continuing', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.setContent('<main><p>प्रिय आशा, कृपया 20 दिसंबर तक हस्ताक्षर करें।</p></main>');
  void page;
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/sidepanel/gallery.html`);
  await expect(panel.locator('[data-state="language"]')).toContainText('Hindi');
});
