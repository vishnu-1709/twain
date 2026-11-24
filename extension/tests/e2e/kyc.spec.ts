import { test, expect, SITE } from './fixtures';

const PASS = 'correct horse battery staple';

test('fill the KYC demo end-to-end in mock mode', async ({ context, openPanel }) => {
  const page = await context.newPage();
  const url = `${SITE}/demo/forms/kyc.html`;
  await page.goto(url);
  const panel = await openPanel(url);

  // Vault setup with the demo persona.
  await panel.getByTestId('onboarding-next').click();
  await panel.getByTestId('pass').fill(PASS);
  await panel.getByTestId('pass2').fill(PASS);
  await panel.getByTestId('create-vault').click();
  await expect(panel.getByTestId('recovery-code')).toBeVisible({ timeout: 30_000 });
  await panel.getByTestId('recovery-done').click();
  await panel.getByTestId('onboarding-done').click();
  await panel.getByTestId('load-persona').click();
  await panel.getByTestId('tab-task').click();

  await panel.getByTestId('request').fill('Fill this form from my vault');
  await panel.getByTestId('start').click();
  await expect(panel.getByTestId('review')).toBeVisible();
  await expect(panel.getByTestId('leak-count').first()).toHaveText('0');
  await expect(panel.locator('[data-status="never_fill"]')).toHaveCount(2);

  // Turn on every sensitive field except PAN.
  for (const sw of await panel.locator('[role="switch"][aria-checked="false"]').all()) {
    const row = sw.locator('xpath=ancestor::li');
    const label = (await row.locator('.row-label').textContent()) ?? '';
    if (label.trim() === 'PAN') continue;
    await sw.click();
  }
  await panel.getByTestId('fill').click();
  await expect(panel.getByTestId('task-message')).toContainText('submit it yourself');

  await expect(page.locator('#kyc-name')).toHaveValue('Asha Raman');
  await expect(page.locator('#kyc-dob')).toHaveValue('2003-08-14');
  await expect(page.locator('#kyc-pan')).toHaveValue('');
  await expect(page.locator('#kyc-pass')).toHaveValue('');
  await expect(page.locator('#kyc-otp')).toHaveValue('');
  await expect(page.locator('#done')).toBeHidden();
});
