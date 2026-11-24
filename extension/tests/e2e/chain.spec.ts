import { test, expect, SITE } from './fixtures';

const PASS = 'correct horse battery staple';

test('email -> PDF summary -> joining form (mock)', async ({ context, openPanel }) => {
  const inbox = await context.newPage();
  await inbox.goto(`${SITE}/demo/inbox/index.html#offer`);
  const inboxPanel = await openPanel(`${SITE}/demo/inbox/index.html*`);
  await inboxPanel.getByTestId('onboarding-next').click();
  await inboxPanel.getByTestId('pass').fill(PASS);
  await inboxPanel.getByTestId('pass2').fill(PASS);
  await inboxPanel.getByTestId('create-vault').click();
  await inboxPanel.getByTestId('recovery-done').click({ timeout: 30_000 });
  await inboxPanel.getByTestId('onboarding-done').click();
  await inboxPanel.getByTestId('load-persona').click();
  await inboxPanel.getByTestId('tab-task').click();
  await inboxPanel.getByTestId('request').fill('Summarise this email');
  await inboxPanel.getByTestId('start').click();
  await expect(inboxPanel.getByTestId('summary')).toBeVisible();
  await expect(inboxPanel.getByTestId('links')).toContainText('Offer letter (PDF)');

  // PDF tab
  const pdf = await context.newPage();
  await pdf.goto(`${SITE}/demo/docs/offer-letter.pdf`);
  const pdfPanel = await openPanel(`${SITE}/demo/docs/offer-letter.pdf`);
  await pdfPanel.getByTestId('unlock-pass').fill(PASS);
  await pdfPanel.getByTestId('unlock').click();
  await pdfPanel.getByTestId('request').fill('Summarise this document');
  await pdfPanel.getByTestId('start').click();
  await expect(pdfPanel.getByTestId('summary')).toContainText('Data Intern');
  await pdfPanel.getByTestId('chain-start').click();
  await expect(pdfPanel.getByTestId('chain')).toBeVisible();
});
