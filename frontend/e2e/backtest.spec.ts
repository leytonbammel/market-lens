import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { mockAllApiRoutes } from './mockApi.ts'

async function switchToEditableScript(page: import('@playwright/test').Page) {
  await page.getByRole('tab', { name: 'Script' }).click()
  const editBtn = page.getByRole('button', { name: 'Edit as script' })
  if (await editBtn.isVisible()) {
    await editBtn.click()
  }
}

test.describe('Backtest view', () => {
  test('opens view, picks a template, runs, and displays result tiles, open trades, and active detail tabs', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=overview')

    await page.getByRole('tab', { name: /Backtest/i }).click()
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()
    await expect(page.getByText(/Tests the 2 assets above, over the range above/i)).toBeVisible()

    // Default strategy opens in Blocks mode ("Price above long average")
    await expect(page.getByRole('tab', { name: 'Blocks' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByText(/Enter when price is above 200-bar average/i)).toBeVisible()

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

    // Default detail tab is Months with visible active state
    const monthsTab = page.getByRole('tab', { name: 'Months' })
    const tradesTab = page.getByRole('tab', { name: /Trades/i })
    await expect(monthsTab).toHaveClass(/is-active/)
    await expect(tradesTab).not.toHaveClass(/is-active/)
    const tabBgDiff = await page.evaluate(() => {
      const tabs = Array.from(document.querySelectorAll('[aria-label="Backtest detail sections"] [role="tab"]'))
      if (tabs.length < 2) return false
      return getComputedStyle(tabs[0]).backgroundColor !== getComputedStyle(tabs[1]).backgroundColor
    })
    expect(tabBgDiff).toBe(true)

    await expect(page.getByRole('region', { name: 'Monthly returns heat table' })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Holding' })).toBeVisible()

    // Trades tab renders open trades ("Still open"), worded exit reasons, and worst/best moves
    await tradesTab.click()
    await expect(tradesTab).toHaveClass(/is-active/)
    await expect(page.getByRole('region', { name: 'Trades table' })).toBeVisible()
    await expect(page.getByText('Still open').first()).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Exit rule' })).toBeVisible()
    await expect(page.getByText('-2.1% / +7.5%')).toBeVisible()

    // Statistics tab includes hold before/after
    await page.getByRole('tab', { name: 'Statistics' }).click()
    await expect(page.getByRole('columnheader', { name: /Hold after/i })).toBeVisible()

    // Plots tab
    await page.getByRole('tab', { name: /Plots/i }).click()
    await expect(page.getByRole('heading', { name: 'Moving average' })).toBeVisible()
  })

  test('builds a 2-condition strategy with blocks, checks exact posted script, and tests duplicate/delete/detach', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)

    let postedScript: string | null = null
    page.on('request', (req) => {
      if (req.url().endsWith('/api/backtest') && req.method() === 'POST') {
        const body = req.postDataJSON() as { script?: string } | null
        postedScript = body?.script ?? null
      }
    })

    await page.goto('/?t=SPY,GLD&view=backtest')
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()

    // Default condition 1 is: price > sma(200). Add a 2nd condition: rsi(14) < 35.
    await page.getByRole('button', { name: '+ Condition' }).click()
    await page.getByLabel('Condition 2 left value', { exact: true }).selectOption('rsi')
    await page.getByLabel('Condition 2 comparison', { exact: true }).selectOption('<')
    const rsiVal = page.getByLabel('Condition 2 right value value', { exact: true })
    await expect(rsiVal).toHaveValue('30')
    await rsiVal.fill('35')
    await rsiVal.press('Enter')

    // Run backtest and verify exact script posted to /api/backtest
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()

    // Update automatically turns on after the first successful run
    await expect(page.getByLabel('Update automatically')).toBeChecked()

    const expectedScript = [
      '# Entry rules',
      'sma_days = param("Entry SMA days", 200, 5, 300, 5)',
      'entry_sma = sma(close, sma_days)',
      'entry_cond = close > entry_sma',
      'rsi_days = param("Entry RSI days", 14, 2, 50, 1)',
      'entry_rsi = rsi(close, rsi_days)',
      'entry_level = param("Entry RSI level", 35, 10, 90, 5)',
      'entry_cond_2 = entry_rsi < entry_level',
      'enter(entry_cond and entry_cond_2)',
    ].join('\n')
    expect(postedScript).toBe(expectedScript)

    // Duplicate condition 2 -> 3 conditions, then delete condition 3 -> 2 conditions
    await page.getByRole('button', { name: 'Duplicate condition 2' }).click()
    await expect(page.getByLabel('Condition 3 left value', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Delete condition 3' }).click()
    await expect(page.getByLabel('Condition 3 left value', { exact: true })).toHaveCount(0)

    // Blocks -> Script detach with Undo back to blocks
    await page.getByRole('tab', { name: 'Script' }).click()
    await expect(page.getByText(/Generated from Blocks/i)).toBeVisible()
    await page.getByRole('button', { name: 'Edit as script' }).click()
    await expect(page.getByLabel('Strategy script')).toBeVisible()

    // Non-destructive Script -> Blocks confirm & Restore my script
    await page.getByLabel('Strategy script').fill('# custom script\nenter(close > sma(close, 33))')
    await page.getByRole('tab', { name: 'Blocks' }).click()
    await expect(page.getByText(/Switch to Blocks\?/i)).toBeVisible()
    await page.getByRole('button', { name: 'Use Blocks' }).click()
    await expect(page.getByRole('button', { name: 'Restore my script' })).toBeVisible()
    await page.getByRole('button', { name: 'Restore my script' }).click()
    await expect(page.getByLabel('Strategy script')).toHaveValue(
      '# custom script\nenter(close > sma(close, 33))'
    )

    // Collapsible two-column editor on desktop (>= 1200px)
    await page.getByRole('button', { name: 'Hide editor' }).click()
    await expect(page.getByRole('button', { name: /Show editor/i })).toBeVisible()
    await page.getByRole('button', { name: /Show editor/i }).click()
    await expect(page.getByRole('button', { name: 'Hide editor' })).toBeVisible()
  })

  test('handles bust run with null calendar and null resampled without crashing', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()

    await switchToEditableScript(page)
    const editor = page.getByLabel('Strategy script')
    await editor.fill('# MOCK_BUST\nenter(close > 0)')
    await page.getByRole('button', { name: 'Run backtest' }).click()

    await expect(page.getByText(/Account equity reached zero/i)).toBeVisible()
    await expect(
      page.getByText(/Monthly breakdown is unavailable because equity reached zero/i)
    ).toBeVisible()
  })

  test('shows live script error with line number and disables run', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()

    await switchToEditableScript(page)
    const editor = page.getByLabel('Strategy script')
    await editor.fill('# test\nunknown_fn(close)\nenter(close > 0)')

    const errBanner = page.locator('.bt-script-error')
    await expect(errBanner).toBeVisible({ timeout: 5000 })
    await expect(errBanner).toContainText('Line 2:')
    await expect(page.getByRole('button', { name: 'Jump to line 2' })).toBeVisible()
    await expect(page.locator('.bt-gutter-line.is-error-line')).toHaveText('2')
    await expect(page.getByRole('button', { name: 'Run backtest' })).toBeDisabled()
  })

  test('has no horizontal page scroll at 390px and passes axe in both themes', async ({ page }) => {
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

    for (const theme of ['dark', 'light'] as const) {
      await page.evaluate((t) => {
        document.documentElement.setAttribute('data-theme', t)
      }, theme)
      const results = await new AxeBuilder({ page }).analyze()
      const failing = results.violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical'
      )
      expect(failing, `axe violations in ${theme} theme`).toEqual([])
    }
  })
})
