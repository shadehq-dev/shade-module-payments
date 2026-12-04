import { expect, test, type APIRequestContext } from '@playwright/test'

/*
 * The admin, against SHADE's test instance with this module installed as a package (SHADE's e2e/module-config.ts).
 * Run with `pnpm test:e2e` after building SHADE. The key is the module's secret setting (the Modules page's form);
 * its screen lists the payments. Nothing calls Mollie here: the keys are made up.
 */

interface CatalogModule { name: string, settings: { values: Record<string, unknown>, secrets: Record<string, boolean> } }
const catalog = async (request: APIRequestContext) => ((await (await request.get('/api/packages/catalog')).json()) as CatalogModule[]).find(plugin => plugin.name === 'payments')!

/** Saves the key on the module's settings form, as an admin does. */
async function saveKey(page: import('@playwright/test').Page, key: string) {
  await page.goto('/module-settings/payments')
  const form = page.getByTestId('module-settings-form')
  await form.getByLabel('Mollie API key').fill(key)
  await form.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Settings saved').first()).toBeVisible()
}

test('keeps the Mollie key encrypted and never shows it again, and says the mode it runs in', async ({ page }) => {
  const key = `test_${'x'.repeat(30)}`
  await saveKey(page, key)
  expect((await page.request.put('/api/packages/catalog/payments/enabled', { data: { enabled: true } })).ok()).toBe(true)
  const stored = await catalog(page.request)
  expect(stored.settings.secrets).toEqual({ mollieApiKey: true })
  expect(JSON.stringify(stored)).not.toContain(key)

  await page.goto('/modules/payments/list')
  await expect(page.getByTestId('payments-mode')).toHaveText('Test mode')
  await expect(page.getByRole('link', { name: 'Payments' }).first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'Mollie key' })).toHaveAttribute('href', '/module-settings/payments')
})

test('filters the payments by status and plugin', async ({ page }) => {
  expect((await page.request.put('/api/packages/catalog/payments/enabled', { data: { enabled: true } })).ok()).toBe(true)
  await page.goto('/modules/payments/list')
  await page.getByRole('combobox', { name: 'Status' }).click()
  await page.getByRole('option', { name: 'Paid' }).click()
  await expect(page.getByText('No payments yet.')).toBeVisible()
  await page.getByRole('textbox', { name: 'InstalledModule' }).fill('commerce')
  await expect(page.getByText('No payments yet.')).toBeVisible()
})

test('says a key that is not Mollie\'s is not set up', async ({ page }) => {
  await saveKey(page, 'sk_not_a_mollie_key')
  expect((await page.request.put('/api/packages/catalog/payments/enabled', { data: { enabled: true } })).ok()).toBe(true)
  await page.goto('/modules/payments/list')
  await expect(page.getByTestId('payments-mode')).toHaveText('Not set up')
  // The real one again, for the other specs.
  await saveKey(page, `test_${'x'.repeat(30)}`)
})
