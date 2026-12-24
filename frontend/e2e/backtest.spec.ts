import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { mockAllApiRoutes } from './mockApi.ts'

test.describe('Backtest view', () => {
  test('opens view, picks a template, runs, and displays result tiles and details', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=overview')

    await page.getByRole('tab', { name: /Backtest/i }).click()
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()
    await expect(page.getByText(/Tests the 2 assets above, over the range above/i)).toBeVisible()

    // Pick a template from the dropdown
    await page.getByLabel('Template').selectOption('ma-cross')
    await expect(page.getByLabel('Strategy name')).toHaveValue('Fast / slow average cross')

    // Run backtest
    await page.getByRole('button', { name: 'Run backtest' }).click()

    // Verify verdict and metric tiles
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
    await expect(page.getByText(/ahead of holding all assets equally/i)).toBeVisible()
    await expect(page.getByRole('list', { name: 'Backtest key metrics' })).toBeVisible()
    await expect(page.getByText('+11.8%').first()).toBeVisible()
    await expect(page.getByText('Hold all: +8.4%')).toBeVisible()

    // Verify chart rendered
    await expect(page.locator('.bt-main-plot .js-plotly-plot')).toBeVisible()

    // Verify detail tabs switch cleanly
    await page.getByRole('tab', { name: 'Months' }).click()
    await expect(page.getByRole('region', { name: 'Monthly returns heat table' })).toBeVisible()

    await page.getByRole('tab', { name: /Plots/i }).click()
    await expect(page.getByRole('heading', { name: 'Moving average' })).toBeVisible()
  })

  test('shows live script error with line number and disables run', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()

    const editor = page.getByLabel('Strategy script')
    await editor.fill('# test\nunknown_fn(close)\nenter(close > 0)')

    const errBanner = page.locator('.bt-script-error')
    await expect(errBanner).toBeVisible({ timeout: 5000 })
    await expect(errBanner).toContainText('Line 2:')
    await expect(page.getByRole('button', { name: 'Jump to line 2' })).toBeVisible()
    await expect(page.locator('.bt-gutter-line.is-error-line')).toHaveText('2')
    await expect(page.getByRole('button', { name: 'Run backtest' })).toBeDisabled()
  })

  test('has no horizontal page scroll at 390px and passes axe accessibility check', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()

    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
    await expect(page.locator('.bt-main-plot .js-plotly-plot')).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(overflow, '390px viewport must not have horizontal page scroll').toBeLessThanOrEqual(1)

    const results = await new AxeBuilder({ page }).analyze()
    const failing = results.violations.filter(
      (v) => v.impact === 'serious' || v.impact === 'critical'
    )
    expect(failing).toEqual([])
  })
})
