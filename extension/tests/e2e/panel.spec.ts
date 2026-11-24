import { test, expect } from './fixtures';

test('side panel opens in mock mode', async ({ openPanel }) => {
  const panel = await openPanel();
  await expect(panel.getByTestId('panel')).toBeVisible();
  await expect(panel.getByTestId('status')).toContainText('Mock models');
});
