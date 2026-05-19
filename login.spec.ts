import { test, expect } from '@playwright/test';

test('login', async ({ page }) => {
  await page.goto('http://localhost:3000/login');

  await page.fill('input[name="username"]', 'admin');
  await page.fill('input[name="password"]', '1234');

await page.getByRole('button', { name: 'Login' }).click();

  // 🔥 WICHTIG: check ob Login geklappt hat
  await expect(page).toHaveURL(/dashboard/);
});