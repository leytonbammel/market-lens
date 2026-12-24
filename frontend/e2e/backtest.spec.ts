import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { mockAllApiRoutes, mockBlocksResponse } from './mockApi.ts'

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
    await expect(page.getByText('Holding: +8.4%')).toBeVisible()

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

    // Statistics tab includes Holding before/after
    await page.getByRole('tab', { name: 'Statistics' }).click()
    await expect(page.getByRole('columnheader', { name: /Holding after/i })).toBeVisible()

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
    const custom = '# custom script REFUSE\nenter(close > sma(close, 33))'
    await page.getByLabel('Strategy script').fill(custom)
    await page.getByRole('tab', { name: 'Blocks' }).click()
    await expect(page.getByRole('button', { name: /Start a fresh block strategy|Use the last blocks/ })).toBeVisible()
    await page.getByRole('button', { name: /Start a fresh block strategy|Use the last blocks/ }).click()
    await expect(page.getByRole('button', { name: 'Restore my script' })).toBeVisible()
    await page.getByRole('button', { name: 'Restore my script' }).click()
    await expect(page.getByLabel('Strategy script')).toHaveValue(custom)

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

  test('saves, reloads, opens, deletes with undo, and imports/exports strategies', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')

    // Pristine default template should NOT show "Unsaved changes"
    await expect(page.getByText('Unsaved changes')).toHaveCount(0)

    // Editing marks unsaved changes; Save clears it
    await page.getByLabel('Strategy name').fill('Saved Trend Alpha')
    await expect(page.getByText('Unsaved changes')).toBeVisible()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Saved "Saved Trend Alpha".')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Saved (1)' })).toBeVisible()

    // Reload page and verify strategy persists in library and can be opened
    await page.reload()
    await expect(page.getByRole('button', { name: 'Saved (1)' })).toBeVisible()

    // Make an unsaved edit, switch template, and verify undo toast restores unsaved draft
    await page.getByLabel('Strategy name').fill('Unsaved Draft WIP')
    await page.getByLabel('Template').selectOption('ma-cross')
    await expect(page.locator('.bt-draft-undo-toast')).toBeVisible()
    await page.locator('.bt-draft-undo-toast').getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(page.getByLabel('Strategy name')).toHaveValue('Unsaved Draft WIP')

    await page.getByRole('button', { name: 'Saved (1)' }).click()
    await expect(page.getByRole('button', { name: /Saved Trend Alpha/i })).toBeVisible()

    // Duplicate & delete with undo
    await page.getByRole('button', { name: 'Duplicate' }).first().click()
    await expect(page.getByRole('button', { name: 'Saved (2)' })).toBeVisible()
    await page.getByRole('button', { name: 'Delete' }).first().click()
    await expect(page.getByRole('button', { name: 'Saved (1)' })).toBeVisible()
    await page.locator('.bt-undo-toast').getByRole('button', { name: 'Undo' }).click()
    await expect(page.getByRole('button', { name: 'Saved (2)' })).toBeVisible()

    // Import JSON file with name conflict -> gets "(2)" suffix
    const importPayload = JSON.stringify({
      format: 'marketlens-strategies',
      version: 1,
      strategies: [
        {
          name: 'Saved Trend Alpha',
          kind: 'script',
          script: 'enter(close > sma(close, 99))\nallocate("slots")',
          params: {},
        },
      ],
    })
    await page.getByLabel('Import strategy JSON file').setInputFiles({
      name: 'import-test.json',
      mimeType: 'application/json',
      buffer: Buffer.from(importPayload, 'utf-8'),
    })
    await expect(page.getByText(/Imported 1 strategy/i)).toBeVisible()
    await expect(page.getByLabel('Strategy name')).toHaveValue('Saved Trend Alpha (2)')
  })

  test('clicks Share link and opens the resulting URL in a new page without overwriting draft or auto-running', async ({
    page,
    browser,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')

    await switchToEditableScript(page)
    await page.getByLabel('Strategy name').fill('Shared Breakout Idea')
    await page.getByLabel('Strategy script').fill('enter(close > sma(close, 42))\nallocate("slots")')

    // Click Share link -> generates compressed URL without hanging
    await page.getByRole('button', { name: 'Share link' }).click()
    const urlInput = page.getByLabel('Shareable strategy link')
    await expect(urlInput).toBeVisible()
    const shareUrl = await urlInput.inputValue()
    expect(shareUrl).toContain('strategy=')

    // Open resulting share URL in a separate browser context (different reader's draft)
    const readerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page2 = await readerCtx.newPage()
    await mockAllApiRoutes(page2)
    await page2.goto(shareUrl)

    // Shows shared banner without overwriting draft or auto-running
    await expect(page2.getByRole('region', { name: 'Shared strategy' })).toBeVisible()
    await expect(page2.getByText('Shared strategy: Shared Breakout Idea')).toBeVisible()
    await expect(page2.getByLabel('Strategy name')).not.toHaveValue('Shared Breakout Idea')
    await expect(page2.getByRole('heading', { name: 'Summary' })).toHaveCount(0)

    // Loading into editor applies the shared strategy
    await page2.getByRole('button', { name: 'Load into editor' }).click()
    await expect(page2.getByLabel('Strategy name')).toHaveValue('Shared Breakout Idea')
    await expect(page2.getByLabel('Strategy script')).toContainText('sma(close, 42)')
    await readerCtx.close()
  })

  test('runs 2D sweep heatmap, applies "Use these values", checks stress/walk-forward/account, and compares two runs', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')

    // Pick 2-parameter template (Fast / slow average cross)
    await page.getByLabel('Template').selectOption('ma-cross')

    // Turn on monthly deposit = 500
    await page.getByRole('button', { name: /Assumptions/i }).click()
    const depositInput = page.getByLabel('Monthly deposit (0 = off)')
    await depositInput.fill('500')
    await depositInput.press('Enter')

    // Run #1
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Your account' })).toBeVisible()
    await expect(page.getByText(/leave monthly deposits out/i)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Account', exact: true })).toBeVisible()

    // Changed assumptions (stress) including Rebalancing day
    await page.getByRole('button', { name: 'Run assumptions check' }).click()
    await expect(page.getByText(/5× the costs/i).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Rebalancing day' })).toBeVisible()

    // Parameters (2D sweep heatmap) & "Use these values"
    await page.getByRole('tab', { name: 'Parameters' }).click()
    await page.getByRole('button', { name: 'Run parameter sweep' }).click()
    await expect(page.getByText(/Best Sharpe expected by luck/i)).toBeVisible()
    await expect(page.getByText(/50% is what picking at random gives/i)).toBeVisible()
    await expect(page.locator('#bt-sec-holdup .js-plotly-plot')).toBeVisible()

    const cellSelect = page.getByLabel('Choose tested cell')
    await cellSelect.selectOption({ index: 1 })
    await page.getByRole('button', { name: 'Use these values' }).click()

    // Walk-forward tab
    await page.getByRole('tab', { name: 'Walk-forward' }).click()
    await expect(page.getByText(/Walk-forward yearly return/i)).toBeVisible()

    // Range & timing tab
    await page.getByRole('tab', { name: 'Range & timing' }).click()
    await expect(page.getByText(/other histories made of the same months/i)).toBeVisible()
    await expect(page.getByText(/The same positions at random times did better/i)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'A few days or trades' })).toBeVisible()
    await expect(page.getByRole('table', { name: /without the best or worst days/i })).toBeVisible()
    await expect(page.getByText('Without its best 10 days the strategy returned +7.0%/yr instead of +14.0%/yr')).toBeVisible()
    await expect(page.getByText('The best 5 of 263 trades made 79% of the profit.')).toBeVisible()

    // Falls & 1-year tab
    await page.getByRole('tab', { name: 'Falls & 1-year' }).click()
    await expect(page.getByRole('heading', { name: 'When markets fell' })).toBeVisible()
    await expect(page.getByText(/Had you started on any day and held for a year/i)).toBeVisible()

    // Run #2 with a different name (params were already changed by "Use these values" above)
    await page.getByLabel('Strategy name').fill('Fast / slow tuned')
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByText(/You have tried 2 variations/i)).toBeVisible()
    await expect(page.locator('#bt-sec-compare .js-plotly-plot')).toBeVisible()
    await expect(page.locator('.bt-compare-metrics-table')).toBeVisible()
  })

  test('collapses editor to compact bar after run at 390px, keeps results in view, supports Parameters and Edit strategy, and fixes rotation gap', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')

    // Before first run, template gallery shows only the first group + "Show all templates"
    await expect(page.getByRole('heading', { name: 'Baseline' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Trend' })).toHaveCount(0)
    const showAllBtn = page.getByRole('button', { name: 'Show all templates' })
    await expect(showAllBtn).toBeVisible()
    await showAllBtn.click()
    await expect(page.getByRole('heading', { name: 'Trend' })).toBeVisible()
    await page.getByRole('button', { name: 'Show fewer templates' }).click()
    await expect(page.getByRole('heading', { name: 'Trend' })).toHaveCount(0)

    // Verify rotation block has no ~100px flex-basis gap at 390px
    await page.getByRole('radio', { name: /Rotation/i }).click()
    const meaningBox = await page.locator('.bt-rotation-grid .bt-operand-meaning').boundingBox()
    const pickLabelBox = await page.getByText('Pick the').boundingBox()
    expect(meaningBox).not.toBeNull()
    expect(pickLabelBox).not.toBeNull()
    expect(pickLabelBox!.y - (meaningBox!.y + meaningBox!.height)).toBeLessThan(48)

    // Switch back to Rules and run backtest
    await page.getByRole('radio', { name: /Rules/i }).click()
    await page.getByRole('button', { name: 'Run backtest' }).click()

    // Compact bar appears with strategy name, summary, Edit strategy, Parameters, Run backtest
    const bar = page.getByRole('region', { name: 'Collapsed strategy summary' })
    await expect(bar).toBeVisible()
    await expect(bar.getByText('Price above long average')).toBeVisible()
    await expect(bar.getByText(/Enter when price is above 200-bar average/i)).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Edit strategy' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Run backtest' })).toBeVisible()

    // Results heading is focused and scrolled into view
    const summaryHeading = page.getByRole('heading', { name: 'Summary' })
    await expect(summaryHeading).toBeVisible()
    await expect(summaryHeading).toBeFocused()
    await expect
      .poll(async () => {
        const box = await summaryHeading.boundingBox()
        return box ? box.y >= 0 && box.y < 844 : false
      })
      .toBe(true)

    // Parameters disclosure in compact bar exposes sliders next to results
    await bar.getByRole('button', { name: /Parameters/i }).click()
    await expect(bar.getByLabel(/Entry SMA days slider/i)).toBeVisible()

    // "Edit strategy" expands the full editor again and moves focus into it
    await bar.getByRole('button', { name: 'Edit strategy' }).click()
    await expect(page.getByLabel('Strategy name')).toBeVisible()
    const focusInEditor = await page.evaluate(() => {
      const col = document.querySelector('.bt-editor-col')
      return Boolean(col && document.activeElement && col.contains(document.activeElement))
    })
    expect(focusInEditor).toBe(true)

    // Failed run at 390px leaves the editor open (does not collapse or steal focus)
    let failOnce = true
    await page.route('**/api/backtest', async (route) => {
      if (failOnce) {
        failOnce = false
        await route.fulfill({ status: 500, body: JSON.stringify({ detail: 'Simulated failure' }) })
        return
      }
      await route.fallback()
    })
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Backtest Error' })).toBeVisible()
    await expect(page.getByLabel('Strategy name')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Collapsed strategy summary' })).toHaveCount(0)

    // Cancelled run at 390px waits for cancel to finish and leaves the editor open
    let holdOnce = true
    await page.route('**/api/backtest', async (route) => {
      if (holdOnce) {
        holdOnce = false
        await new Promise((r) => setTimeout(r, 4000))
        await route.abort()
        return
      }
      await route.fallback()
    })
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Run backtest' })).toBeEnabled()
    await expect(page.getByLabel('Strategy name')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Collapsed strategy summary' })).toHaveCount(0)

    // Automatic update after editing a parameter finishes (response handled & new results shown) and leaves editor open
    const autoUpdateResponse = page.waitForResponse(
      (res) => res.url().endsWith('/api/backtest') && res.status() === 200
    )
    const smaInput = page.locator('.bt-param-row .bt-input--num').first()
    await smaInput.fill('180')
    await smaInput.press('Enter')
    await autoUpdateResponse
    await expect(page.getByRole('button', { name: 'Run backtest' })).toBeEnabled()
    await expect(page.getByText(/Settings changed - run again/i)).toHaveCount(0)
    await expect(page.getByLabel('Strategy name')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Collapsed strategy summary' })).toHaveCount(0)

    // Dropped queued run: press Run while script check is pending, let check fail, then fix script and let auto-update finish -> editor stays open
    await switchToEditableScript(page)
    let delayBrokenCheck = true
    await page.route('**/api/backtest/check', async (route) => {
      const body = route.request().postDataJSON() as { script?: string } | null
      if (delayBrokenCheck && body?.script?.includes('BROKEN_SYNTAX')) {
        delayBrokenCheck = false
        await new Promise((r) => setTimeout(r, 600))
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: false,
            error: { message: 'Unknown name BROKEN_SYNTAX', line: 1, column: 1 },
          }),
        })
        return
      }
      await route.fallback()
    })
    const scriptArea = page.getByLabel('Strategy script')
    await scriptArea.fill('BROKEN_SYNTAX(close)\nenter(close > 0)')
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.locator('.bt-script-error')).toBeVisible({ timeout: 5000 })

    // Fix the script and let automatic update complete -> editor must remain open
    const recoveryRun = page.waitForResponse(
      (res) => res.url().endsWith('/api/backtest') && res.status() === 200
    )
    await scriptArea.fill('n = param("Days", 150, 20, 300, 10)\nenter(close > sma(close, n))')
    await recoveryRun
    await expect(page.getByRole('button', { name: 'Run backtest' })).toBeEnabled()
    await expect(page.getByLabel('Strategy name')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Collapsed strategy summary' })).toHaveCount(0)
  })

  test('keeps script highlight layer aligned with textarea when resized and scrolled both ways', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await switchToEditableScript(page)

    const longLines = [
      'def gap(x, n=50):',
      '    return (x - sma(x, n)) / sma(x, n)  # ' + 'long_comment_segment_'.repeat(8),
      ...Array.from(
        { length: 58 },
        (_, i) => `# line ${i + 3}: ${'padding_text_for_horizontal_scroll_'.repeat(4)}`
      ),
      'enter(gap(close, 50) > 0)',
    ].join('\n')

    const ta = page.getByLabel('Strategy script')
    await ta.fill(longLines)

    const metrics = await page.evaluate(async () => {
      const textarea = document.querySelector<HTMLTextAreaElement>('.bt-textarea')!
      const highlight = document.querySelector<HTMLPreElement>('.bt-code-highlight')!
      const code = highlight.querySelector<HTMLElement>('code')!

      textarea.style.height = '140px'
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

      textarea.scrollTop = 260
      textarea.scrollLeft = 140
      textarea.dispatchEvent(new Event('scroll'))
      await new Promise((r) => requestAnimationFrame(r))

      const taStyle = getComputedStyle(textarea)
      const codeStyle = getComputedStyle(code)
      return {
        taScrollTop: textarea.scrollTop,
        hiScrollTop: highlight.scrollTop,
        taScrollLeft: textarea.scrollLeft,
        hiScrollLeft: highlight.scrollLeft,
        taClientW: textarea.clientWidth,
        hiClientW: highlight.clientWidth,
        taClientH: textarea.clientHeight,
        hiClientH: highlight.clientHeight,
        taFont: {
          fontFamily: taStyle.fontFamily,
          fontSize: taStyle.fontSize,
          fontWeight: taStyle.fontWeight,
          lineHeight: taStyle.lineHeight,
          letterSpacing: taStyle.letterSpacing,
          tabSize: taStyle.tabSize,
          whiteSpace: taStyle.whiteSpace,
        },
        codeFont: {
          fontFamily: codeStyle.fontFamily,
          fontSize: codeStyle.fontSize,
          fontWeight: codeStyle.fontWeight,
          lineHeight: codeStyle.lineHeight,
          letterSpacing: codeStyle.letterSpacing,
          tabSize: codeStyle.tabSize,
          whiteSpace: codeStyle.whiteSpace,
        },
      }
    })

    expect(metrics.taScrollTop).toBeGreaterThan(0)
    expect(metrics.taScrollLeft).toBeGreaterThan(0)
    expect(metrics.hiScrollTop).toBe(metrics.taScrollTop)
    expect(metrics.hiScrollLeft).toBe(metrics.taScrollLeft)
    expect(metrics.hiClientW).toBe(metrics.taClientW)
    expect(metrics.hiClientH).toBe(metrics.taClientH)
    expect(metrics.codeFont).toEqual(metrics.taFont)
  })

  test('builds and runs a Pair mode strategy, preserves rebalance on exit, saves A=B draft across reload, and sends asset_costs', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)

    let postedBody: { script?: string; settings?: { asset_costs?: Record<string, number> } } | null = null
    page.on('request', (req) => {
      if (req.url().endsWith('/api/backtest') && req.method() === 'POST') {
        postedBody = req.postDataJSON() as typeof postedBody
      }
    })

    await page.goto('/?t=SPY,GLD&view=backtest')
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()

    // Set Rotation rebalance to Quarterly, switch to Pair, then back to Rotation -> stays Quarterly
    await page.getByRole('radio', { name: /Rotation/i }).click()
    await page.getByLabel('Rebalance').selectOption('quarterly')
    await page.getByRole('radio', { name: /Pair/i }).click()
    await expect(page.getByRole('heading', { name: 'Pair spread' })).toBeVisible()
    await expect(page.getByText(/Stops are unavailable in Pair mode/i)).toBeVisible()
    await page.getByRole('radio', { name: /Rotation/i }).click()
    await expect(page.getByLabel('Rebalance')).toHaveValue('quarterly')

    // Switch back to Pair builder mode
    await page.getByRole('radio', { name: /Pair/i }).click()
    await expect(page.getByLabel('Asset A')).toHaveValue('SPY')
    await expect(page.getByLabel('Asset B')).toHaveValue('GLD')

    // Shows existing "needs shorts" warning when allow_short is off
    await expect(
      page.getByText(/This script uses short positions, but Short positions is currently off/i)
    ).toBeVisible()

    // Same asset A & B triggers validation error, disables Run, but can be saved and survives reload + another save
    await page.getByLabel('Asset B').selectOption('SPY')
    await expect(page.getByText('Asset A and Asset B must be two different assets.').first()).toBeVisible()
    await expect(page.getByRole('button', { name: 'Run backtest' })).toBeDisabled()
    await page.getByLabel('Strategy name').fill('Pair Same Asset Draft')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Saved (1)' })).toBeVisible()

    await page.reload()
    await expect(page.getByRole('button', { name: 'Saved (1)' })).toBeVisible()
    await page.getByLabel('Template').selectOption('ma-cross')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Saved (2)' })).toBeVisible()

    await page.reload()
    await page.getByRole('button', { name: 'Saved (2)' }).click()
    const savedList = page.locator('.bt-saved-list')
    await expect(savedList.getByRole('button', { name: /Pair Same Asset Draft/i })).toBeVisible()
    await expect(savedList.getByRole('button', { name: /Fast \/ slow average cross/i })).toBeVisible()
    await savedList.getByRole('button', { name: /Pair Same Asset Draft/i }).click()

    // Restore Asset B = GLD, adjust size per leg to 40%, enable Short positions & set SPY custom cost
    await page.getByLabel('Asset B').selectOption('GLD')
    const legInput = page.getByLabel('Size per leg (%)')
    await legInput.fill('40')
    await legInput.press('Enter')

    await page.getByRole('button', { name: /Assumptions/i }).click()
    await page.getByLabel('Allow short positions').check()
    await expect(
      page.getByText(/This script uses short positions, but Short positions is currently off/i)
    ).toHaveCount(0)

    await page.getByRole('button', { name: /Costs per asset/i }).click()
    const spyCost = page.getByLabel('SPY (%)')
    await spyCost.fill('0.25')
    await spyCost.press('Enter')

    // Run backtest and check compiled pair script + filtered settings.asset_costs
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
    expect(postedBody?.script).toContain('zscore(log(series("SPY")) - log(series("GLD")), lookback)')
    expect(postedBody?.script).toContain('param("Size per leg (%)", 40, 5, 100, 5)')
    expect(postedBody?.script).toContain('target(leg_a + leg_b)')
    expect(postedBody?.script).not.toContain('stop_loss(')
    expect(postedBody?.settings?.asset_costs).toEqual({ SPY: 0.0025 })
  })

  test('switches Holding/benchmark in market contribution and opens Price and positions chart from trade row by click and keyboard', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')

    // Set a benchmark so both Holding and benchmark appear in the market contribution switch
    await page.getByRole('button', { name: /Assumptions/i }).click()
    const benchInput = page.getByLabel('Benchmark ticker (blank for none)')
    await benchInput.fill('SPY')
    await benchInput.press('Enter')

    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'How much came from the market' })).toBeVisible()

    const marketSection = page.getByRole('region', { name: 'How much came from the market' })
    await expect(marketSection.getByText(/A 1% day for Holding was on average a 0\.78% day here/i)).toBeVisible()
    await expect(marketSection.getByText(/cannot be told apart from chance/i)).toBeVisible()
    await expect(marketSection.getByText(/Mixing 80% Holding with 20% cash/i)).toBeVisible()
    await expect(marketSection.getByText(/made 71% of the rise; when it fell, it took 45% of the fall/i)).toBeVisible()

    // Switch to benchmark (SPY)
    const switchGroup = marketSection.getByRole('group', { name: 'Compare market contribution against' })
    await switchGroup.getByRole('button', { name: 'SPY' }).click()
    await expect(switchGroup.getByRole('button', { name: 'SPY' })).toHaveAttribute('aria-pressed', 'true')
    await expect(marketSection.getByText(/A 1% day for SPY was on average a 0\.62% day here/i)).toBeVisible()
    await expect(marketSection.getByText(/The 95% range lies above 0%/i)).toBeVisible()
    await expect(marketSection.getByText(/made 82% of the rise; when it fell, it took 38% of the fall/i)).toBeVisible()

    // Switch back to Holding
    await switchGroup.getByRole('button', { name: 'Holding' }).click()
    await expect(switchGroup.getByRole('button', { name: 'Holding' })).toHaveAttribute('aria-pressed', 'true')

    // Open Trades tab and click the SPY trade row
    await page.getByRole('tab', { name: /Trades/i }).click()
    const spyTradeRow = page.getByRole('row', { name: /View SPY long trade/i })
    await expect(spyTradeRow).toBeVisible()
    await spyTradeRow.click()

    // Switches to Assets tab with Price and positions chart zoomed to SPY trade
    await expect(page.getByRole('tab', { name: /Assets/i })).toHaveAttribute('aria-selected', 'true')
    const chartRegion = page.getByRole('region', { name: 'Price and positions chart' })
    await expect(chartRegion.getByRole('combobox', { name: 'Price and positions' })).toHaveValue('SPY')
    await expect(page.locator('.bt-pp-plot .js-plotly-plot')).toBeVisible()
    await expect(chartRegion.getByText(/Zoomed: long 2025-07-01/i)).toBeVisible()
    await expect(chartRegion.getByLabel('Weight panel')).toBeChecked()
    await expect(chartRegion.getByLabel('Log scale')).not.toBeChecked()

    // Focus moved to the chart wrapper
    await expect(chartRegion).toBeFocused()

    // Assert every trade mark lies on the price line (same date, within 0.1%)
    const markCheck = await page.evaluate(() => {
      const gd = document.querySelector('.bt-pp-plot .js-plotly-plot') as
        | (HTMLElement & {
            data?: Array<{ name?: string; mode?: string; x?: string[]; y?: number[] }>
          })
        | null
      const traces = gd?.data ?? []
      const priceTrace = traces.find((t) => t.name === 'SPY' && t.mode === 'lines')
      if (!priceTrace?.x || !priceTrace?.y) return { ok: false, checked: 0, reason: 'no price trace' }
      const byDate = new Map<string, number>()
      priceTrace.x.forEach((d, i) => byDate.set(d, priceTrace.y![i]))
      const markTraces = traces.filter((t) => t.mode === 'markers')
      let checked = 0
      for (const mt of markTraces) {
        for (let i = 0; i < (mt.x?.length ?? 0); i += 1) {
          const d = mt.x![i]
          const y = mt.y![i]
          const lineY = byDate.get(d)
          if (lineY === undefined || Math.abs(y - lineY) / Math.abs(lineY) > 0.001) {
            return { ok: false, checked, reason: `mismatch on ${d}: mark=${y} line=${lineY}` }
          }
          checked += 1
        }
      }
      return { ok: checked > 0, checked, reason: '' }
    })
    expect(markCheck.ok, markCheck.reason).toBe(true)
    expect(markCheck.checked).toBe(2)

    // Reset zoom clears the zoom banner; Back to trades returns focus to the SPY trade row
    await page.getByRole('button', { name: 'Reset zoom' }).click()
    await expect(page.getByText(/Zoomed:/i)).toHaveCount(0)
    await page.getByRole('button', { name: 'Back to trades' }).click()
    await expect(page.getByRole('tab', { name: /Trades/i })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('row', { name: /View SPY long trade/i })).toBeFocused()

    // Open the GLD trade row by keyboard (Enter) -> focus moves to chart wrapper
    const gldTradeRow = page.getByRole('row', { name: /View GLD long trade/i })
    await gldTradeRow.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('tab', { name: /Assets/i })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('combobox', { name: 'Price and positions' })).toHaveValue('GLD')
    await expect(page.locator('.bt-pp-plot .js-plotly-plot')).toBeVisible()
    await expect(page.getByText(/Zoomed: long 2025-11-01 → Still open/i)).toBeVisible()
    await expect(page.getByRole('region', { name: 'Price and positions chart' })).toBeFocused()

    // Back to trades returns focus to GLD row, then Space opens it too
    await page.getByRole('button', { name: 'Back to trades' }).click()
    await expect(page.getByRole('row', { name: /View GLD long trade/i })).toBeFocused()
    await page.keyboard.press('Space')
    await expect(page.getByRole('tab', { name: /Assets/i })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('combobox', { name: 'Price and positions' })).toHaveValue('GLD')
    await expect(page.getByRole('region', { name: 'Price and positions chart' })).toBeFocused()
  })

  test('Task 6.1: automatic updates do not retry after a failure or after Cancel', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)

    let runCalls = 0
    let mode: 'ok' | 'fail' | 'slow' = 'ok'
    await page.route('**/api/backtest', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      runCalls += 1
      if (mode === 'fail') {
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            detail: [
              {
                type: 'greater_than_equal',
                loc: ['body', 'settings', 'capital'],
                msg: 'Input should be greater than or equal to 100',
              },
            ],
          }),
        })
        return
      }
      if (mode === 'slow') {
        await new Promise((resolve) => setTimeout(resolve, 4000))
        await route.fallback()
        return
      }
      await route.fallback()
    })

    await page.goto('/?t=SPY,GLD&view=backtest')
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
    expect(runCalls).toBe(1)

    // Auto-update is now on. Make the next run fail with 422, then change an assumption.
    mode = 'fail'
    await page.locator('.bt-assumptions-toggle').click()
    const depositInput = page.getByLabel('Monthly deposit (0 = off)')
    await depositInput.fill('250')
    await depositInput.press('Enter')

    // Wait for the friendly validation sentence (never raw JSON)
    await expect(
      page.getByText('Starting money must be greater than or equal to 100.', { exact: true })
    ).toBeVisible()
    const callsAfterFail = runCalls
    expect(callsAfterFail).toBe(2)

    // Wait well past the 600ms auto-update debounce: request count must not increase
    await page.waitForTimeout(1500)
    expect(runCalls).toBe(callsAfterFail)

    // Now test Cancel: change deposit again with a slow response, click Cancel, confirm no retry
    mode = 'slow'
    await depositInput.fill('500')
    await depositInput.press('Enter')
    const cancelBtn = page.getByRole('button', { name: 'Cancel' })
    await expect(cancelBtn).toBeVisible()
    await cancelBtn.click()
    await expect(cancelBtn).toHaveCount(0)

    const callsAfterCancel = runCalls
    await page.waitForTimeout(1500)
    expect(runCalls).toBe(callsAfterCancel)
  })

  test('Task 6.5: problem response keeps last good result and Compare, and auto-update recovers', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)

    let returnWarmUp = false
    await page.route('**/api/backtest', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      if (returnWarmUp) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            reason: 'warm_up',
            excluded: [],
            lookback_days: 500,
          }),
        })
        return
      }
      await route.fallback()
    })

    await page.goto('/?t=SPY,GLD&view=backtest')
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Compare Runs' })).toBeVisible()

    // Trigger a warm_up problem via an assumption change
    returnWarmUp = true
    await page.locator('.bt-assumptions-toggle').click()
    const depositInput = page.getByLabel('Monthly deposit (0 = off)')
    await depositInput.fill('300')
    await depositInput.press('Enter')

    // Problem appears above the earlier good result; Compare stays; starter templates stay hidden
    await expect(
      page.getByRole('heading', { name: 'Not enough history to warm up indicators' })
    ).toBeVisible()
    await expect(
      page.getByText(/Showing results from an earlier run/i)
    ).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Compare Runs' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Try a Strategy' })).toHaveCount(0)

    // Fix the condition and change a setting -> automatic update recovers on its own
    returnWarmUp = false
    await depositInput.fill('0')
    await depositInput.press('Enter')

    await expect(
      page.getByRole('heading', { name: 'Not enough history to warm up indicators' })
    ).toHaveCount(0)
    await expect(page.getByText(/Showing results from an earlier run/i)).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
  })

  test('Task 6.6: dirty persists across reload so picking a template offers undo', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')

    const nameInput = page.getByLabel('Strategy name')
    await nameInput.fill('My custom draft name')
    await expect(nameInput).toHaveValue('My custom draft name')

    // Reload the page: dirty flag must persist
    await page.reload()
    await expect(page.getByLabel('Strategy name')).toHaveValue('My custom draft name')

    // Pick a different template -> undo toast appears
    const templateSelect = page.getByLabel('Template', { exact: true })
    await templateSelect.selectOption('dual-momentum')
    const undoToast = page.locator('.bt-draft-undo-toast')
    await expect(undoToast).toBeVisible()

    // Click Undo -> restores the custom draft
    await undoToast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(page.getByLabel('Strategy name')).toHaveValue('My custom draft name')
  })

  test('Task 6.7 & 6.13: shared strategy HTML in name creates no link in Plotly legend, and When it worked renders', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)

    const evilName = '<a href="https://evil.example">Click</a>'
    const payload = {
      v: 1,
      s: {
        name: evilName,
        kind: 'script',
        script: 'target = 1',
        params: {},
      },
      cfg: { capital: 10000, fee: 0.0005, slippage: 0.0005, fixed_fee: 0, fill: 'next', max_leverage: 1, allow_short: false, borrow_rate: 0.03, deposit: 0, holdout: 0.3 },
      b: 'SPY',
    }
    const token =
      'p.' +
      Buffer.from(JSON.stringify(payload), 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '')

    await page.goto(`/?t=SPY,GLD&view=backtest&strategy=${token}`)
    const sharedBanner = page.getByRole('region', { name: 'Shared strategy' })
    await expect(sharedBanner).toBeVisible()
    await sharedBanner.getByRole('button', { name: 'Load into editor' }).click()

    // Item 6: undo toast appears when loading a shared strategy into editor
    await expect(page.locator('.bt-draft-undo-toast')).toBeVisible()

    // Run backtest and inspect Plotly legend: no live <a> element for evil.example
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.locator('#bt-sec-chart .js-plotly-plot')).toBeVisible()
    await expect(page.locator('#bt-sec-chart .js-plotly-plot a[href*="evil.example"]')).toHaveCount(
      0
    )
    await expect(page.locator('#bt-sec-chart .js-plotly-plot a')).toHaveCount(0)

    // Item 13: "When it worked" table in Does it hold up? > Falls & 1-year
    await page.getByRole('tab', { name: 'Falls & 1-year' }).click()
    await expect(page.getByRole('heading', { name: 'When it worked' })).toBeVisible()
    await expect(page.getByText(/Holding above or below its 200-day average/i)).toBeVisible()
    await expect(page.getByText(/short sample/i).first()).toBeVisible()
  })

  test('Fix round 1 (3): cancelling while Loading prices does not start the run once loading finishes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)

    let runCalls = 0
    let releaseJob = false
    await page.route('**/api/backtest', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      runCalls += 1
      await route.fallback()
    })
    await page.route('**/api/assets/load', async (route) => {
      const body = route.request().postDataJSON() as { tickers?: string[] } | null
      if (body?.tickers?.includes('TLT')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            jobs: [{ job_id: 'job-tlt-slow', ticker: 'TLT', state: 'running' }],
            fresh: body.tickers.filter((t) => t !== 'TLT'),
          }),
        })
        return
      }
      await route.fallback()
    })
    await page.route('**/api/assets/jobs**', async (route) => {
      if (route.request().url().includes('job-tlt-slow')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              job_id: 'job-tlt-slow',
              ticker: 'TLT',
              state: releaseJob ? 'ok' : 'running',
              detail: null,
            },
          ]),
        })
        return
      }
      await route.fallback()
    })

    await page.goto('/?t=SPY,GLD&view=backtest')
    // Complete one run so autoUpdate is turned on
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
    expect(runCalls).toBe(1)

    // Switch benchmark to TLT which triggers slow price loading, then queue a run and Cancel while loading
    await page.locator('.bt-assumptions-toggle').click()
    const benchInput = page.getByLabel('Benchmark ticker (blank for none)')
    await benchInput.fill('TLT')
    await benchInput.press('Enter')

    await expect(page.getByText(/Waiting for price history: TLT/i)).toBeVisible()
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('button', { name: /Loading prices/i })).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0)

    // Now finish loading TLT prices; the cancelled run must NOT auto-start
    releaseJob = true
    await expect(page.getByText(/Waiting for price history: TLT/i)).toHaveCount(0, {
      timeout: 5000,
    })
    await page.waitForTimeout(1200)
    expect(runCalls).toBe(1)
  })

  test('Fix round 1 (4): after reload with auto-update on, a failed first run still allows later edits to auto-run', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)

    let failNext = false
    await page.route('**/api/backtest', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      if (failNext) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Temporary error' }),
        })
        return
      }
      await route.fallback()
    })

    await page.goto('/?t=SPY,GLD&view=backtest')
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()

    // Reload with autoUpdate persisted as true; make the first run after reload fail
    failNext = true
    await page.reload()
    await expect(page.getByLabel('Update automatically')).toBeChecked()
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Backtest Error' })).toBeVisible()

    // Now allow runs to succeed and edit a setting -> auto-update must run and succeed
    failNext = false
    await page.locator('.bt-assumptions-toggle').click()
    const depositInput = page.getByLabel('Monthly deposit (0 = off)')
    await depositInput.fill('200')
    await depositInput.press('Enter')

    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Backtest Error' })).toHaveCount(0)
  })

  test('Fix round 1 (7): returning draft to the displayed result drops error and earlier-run label', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)

    let failRequest = false
    await page.route('**/api/backtest', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      if (failRequest) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ detail: 'Server failure' }),
        })
        return
      }
      await route.fallback()
    })

    await page.goto('/?t=SPY,GLD&view=backtest')
    await page.getByRole('button', { name: 'Run backtest' }).click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()

    // Change deposit to 250 with failing backend -> error + "earlier run" label appear
    failRequest = true
    await page.locator('.bt-assumptions-toggle').click()
    const depositInput = page.getByLabel('Monthly deposit (0 = off)')
    await depositInput.fill('250')
    await depositInput.press('Enter')
    await expect(page.getByRole('heading', { name: 'Backtest Error' })).toBeVisible()
    await expect(page.getByText(/Showing results from an earlier run/i)).toBeVisible()

    // Revert deposit back to 0 (matching displayed result) -> error and earlier-run label drop
    await depositInput.fill('0')
    await depositInput.press('Enter')
    await expect(page.getByRole('heading', { name: 'Backtest Error' })).toHaveCount(0)
    await expect(page.getByText(/Showing results from an earlier run/i)).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()
  })

  test('Task 7: a script turns into blocks with a notice, and Undo brings back the script and its values', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await switchToEditableScript(page)
    const script = '# PLOTS\nenter(close > sma(close, param("Trend days", 150, 20, 300, 10)))'
    await page.getByLabel('Strategy script').fill(script)
    await expect(page.getByText('Valid (')).toBeVisible()
    await page.getByRole('tab', { name: 'Blocks' }).click()

    const live = page.locator('.sr-only[role="status"]')
    await expect(live).toContainText('Converted to blocks. It asks for exactly the same as the script.')
    await expect(live).toContainText('The lines drawn by plot() are left out.')
    await expect(page.getByRole('tab', { name: 'Blocks' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('Strategy name')).toHaveValue(/.+/)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

    await page.getByRole('button', { name: 'Undo conversion to blocks' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('tab', { name: 'Script' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('Strategy script')).toHaveValue(script)
    await expect(live).toContainText('Your script is back, as it was.')

    // Convert again, change a block, then restore the script: the text is identical
    await page.getByRole('tab', { name: 'Blocks' }).click()
    await expect(live).toContainText('Your script is kept.')
    await expect(page.getByRole('button', { name: 'Restore my script' })).toHaveCount(0)
    await page.getByRole('button', { name: /Delete condition 1|Duplicate condition 1/ }).first().click()
    await expect(page.getByRole('button', { name: 'Undo conversion to blocks' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Restore my script' }).click()
    await expect(page.getByLabel('Strategy script')).toHaveValue(script)
  })

  test('Task 7: a refusal keeps the script, gives the reason and offers a fresh block strategy', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await switchToEditableScript(page)
    const script = '# REFUSE\nenter(close > 1)'
    await page.getByLabel('Strategy script').fill(script)
    await page.getByRole('tab', { name: 'Blocks' }).click()
    await expect(page.locator('.sr-only[role="status"]')).toContainText(
      'Blocks cannot say a custom function.'
    )
    await expect(page.getByRole('tab', { name: 'Script' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('Strategy script')).toHaveValue(script)
    const fresh = page.getByRole('button', { name: /Start a fresh block strategy|Use the last blocks/ })
    await fresh.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('tab', { name: 'Blocks' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('button', { name: 'Restore my script' })).toBeVisible()
  })

  test('Task 7: a script edited while the answer is pending is not replaced', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let calls = 0
    await page.route('**/backtest/blocks', async (route) => {
      calls += 1
      await gate
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify(mockBlocksResponse('enter(close > 1)')),
      })
    })
    await page.goto('/?t=SPY,GLD&view=backtest')
    await switchToEditableScript(page)
    await page.getByLabel('Strategy script').fill('enter(close > 1)')
    await page.getByRole('tab', { name: 'Blocks' }).click()
    await page.getByRole('tab', { name: 'Blocks' }).click()
    await expect.poll(() => calls).toBe(1)
    await page.getByLabel('Strategy script').fill('enter(close > 2)')
    release()
    await expect(page.locator('.sr-only[role="status"]')).not.toContainText('Converting')
    await expect(page.getByRole('tab', { name: 'Script' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByLabel('Strategy script')).toHaveValue('enter(close > 2)')
  })

  test('Fix round 2: after a reload the kept script and its changed parameter come back', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await switchToEditableScript(page)
    const script = '# mine\nenter(close > sma(close, param("Trend days", 150, 20, 300, 10)))'
    await page.getByLabel('Strategy script').fill(script)
    const field = page.getByRole('textbox', { name: /^Trend days/ }).first()
    await field.fill('190')
    await field.press('Enter')
    await expect(field).toHaveValue('190')
    await page.getByRole('tab', { name: 'Blocks' }).click()
    await expect(page.locator('.sr-only[role="status"]')).toContainText('Your script is kept.')
    await page.getByRole('button', { name: 'Duplicate condition 1' }).first().click()
    await page.waitForTimeout(300)
    await page.reload()
    await page.getByRole('button', { name: 'Restore my script' }).click()
    await expect(page.getByLabel('Strategy script')).toHaveValue(script)
    await expect(page.getByRole('textbox', { name: /^Trend days/ }).first()).toHaveValue('190')
  })

  test('Run all checks fills in what has not run, once, and can be cancelled', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockAllApiRoutes(page)
    const calls: string[] = []
    let hold = true
    await page.route(/\/backtest\/(stress|sweep)$/, async (route) => {
      calls.push(route.request().url().split('/').pop() ?? '')
      if (hold) return // never answered: the page has to cancel it
      await route.fallback()
    })
    await page.goto('/?t=SPY,GLD&view=backtest')
    await page.getByRole('button', { name: 'Run backtest' }).first().click()
    const section = page.locator('#bt-sec-holdup')
    const all = section.getByRole('button', { name: 'Run all checks' })
    await all.click()
    await expect(section.getByRole('status').first()).toContainText('Testing changed assumptions')
    await section.getByRole('button', { name: 'Cancel checks' }).click()
    await expect(all).toBeEnabled()
    expect(calls).toEqual(['stress'])
    hold = false
    await all.click()
    // The button also gives way to Cancel while the checks run, so wait for the results first.
    await expect(section.getByRole('list', { name: 'Robustness checklist' })).not.toContainText('Not run')
    await expect(section.getByRole('button', { name: 'Cancel checks' })).toHaveCount(0)
    await expect(all).toHaveCount(0)
    expect(calls).toEqual(['stress', 'stress', 'sweep'])
  })

  test('shows how often each rule was true in the Statistics tab only, also at 390px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')

    await page.getByRole('button', { name: 'Run backtest' }).first().click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()

    const heading = page.getByRole('heading', { name: 'How often each rule was true' })
    await page.getByRole('tab', { name: /^Assets/ }).click()
    await expect(heading).toHaveCount(0)
    await page.getByRole('tab', { name: 'Statistics' }).click()
    const rulesSection = page.getByRole('region', { name: 'How often each rule was true' })
    await expect(heading).toBeVisible()
    await expect(rulesSection.getByRole('columnheader', { name: 'Rule or condition' })).toBeVisible()
    await expect(rulesSection.getByRole('columnheader', { name: 'Share of days true' })).toBeVisible()
    await expect(rulesSection.getByRole('rowheader', { name: 'Enter: all of these' })).toBeVisible()
    await expect(rulesSection.getByRole('rowheader', { name: 'close > sma(close, 200)' })).toBeVisible()
    await expect(rulesSection.getByRole('rowheader', { name: 'Exit', exact: true })).toBeVisible()
    await expect(rulesSection.getByRole('cell', { name: '42%' })).toBeVisible()
    await expect(rulesSection.getByRole('cell', { name: 'under 1%' })).toBeVisible()
    await expect(
      page.getByText(
        "Counted over every asset's trading days in the test. A rule can be true on days when nothing happens, for example while the asset is already held."
      )
    ).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(overflow, '390px viewport must not scroll sideways with rules table').toBeLessThanOrEqual(1)
  })

  test('shows closed trade figures and how trades ended in Trades tab only, with no overflow at 390px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')

    await page.getByRole('button', { name: 'Run backtest' }).first().click()
    await expect(page.getByRole('heading', { name: 'Summary' })).toBeVisible()

    const heading = page.getByRole('heading', { name: 'How trades ended' })
    const summaryList = page.getByRole('list', { name: 'Closed trade figures' })

    // Absent in Assets and Statistics tabs
    await page.getByRole('tab', { name: /^Assets/ }).click()
    await expect(heading).toHaveCount(0)
    await expect(summaryList).toHaveCount(0)

    await page.getByRole('tab', { name: 'Statistics' }).click()
    await expect(heading).toHaveCount(0)
    await expect(summaryList).toHaveCount(0)

    // Visible in Trades tab
    await page.getByRole('tab', { name: /^Trades/ }).click()
    await expect(summaryList).toBeVisible()
    await expect(summaryList).toContainText('Win rate')
    await expect(summaryList).toContainText('62.5%')
    await expect(summaryList).toContainText('Average gain')
    await expect(summaryList).toContainText('+3.2%')
    await expect(summaryList).toContainText('Average loss')
    await expect(summaryList).toContainText('-1.5%')
    await expect(summaryList).toContainText('Profit factor')
    await expect(summaryList).toContainText('2.10')
    await expect(summaryList).toContainText(
      'Money made by gaining trades divided by money lost by losing ones'
    )

    await expect(heading).toBeVisible()
    const exitsRegion = page.getByRole('region', { name: 'How trades ended' })
    await expect(exitsRegion.getByRole('columnheader', { name: 'Exit' })).toBeVisible()
    await expect(exitsRegion.getByRole('columnheader', { name: 'Next 20 days' })).toBeVisible()
    await expect(exitsRegion.getByRole('columnheader', { name: 'Usual 20 days' })).toBeVisible()
    await expect(exitsRegion.getByRole('rowheader', { name: 'Exit rule' })).toBeVisible()
    await expect(exitsRegion.getByRole('rowheader', { name: 'Stop loss' })).toBeVisible()
    await expect(exitsRegion.getByRole('cell', { name: '+1.4%' })).toBeVisible()
    await expect(exitsRegion.getByRole('cell', { name: '+1.9%' })).toBeVisible()
    await expect(
      page.getByText(
        'Next 20 days: what the price did on average after the exit, seen from the side of the trade. Above the usual figure, leaving early cost something; below it, leaving helped. It is an average of few cases that often overlap, so small differences mean little.'
      )
    ).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
    expect(overflow, '390px viewport must not scroll sideways with exits table').toBeLessThanOrEqual(1)
  })

  test('script editor assists while typing: autocomplete, Tab/Enter/Escape, Ctrl+Z undo, signature bar, comments, and axe', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()

    await switchToEditableScript(page)
    const editor = page.getByLabel('Strategy script')
    await expect(editor).toHaveAttribute('aria-autocomplete', 'list')

    // Clear editor and focus
    await editor.fill('')
    await editor.click()

    // Type "sm" -> suggestion list opens with sma, focus stays in textarea
    await page.keyboard.type('sm')
    const listbox = page.getByRole('listbox', { name: 'Script suggestions' })
    await expect(listbox).toBeVisible()
    await expect(listbox.getByRole('option', { name: /sma/ })).toBeVisible()
    await expect(editor).toBeFocused()
    await expect(editor).toHaveAttribute('aria-controls', /.+/)
    await expect(editor).toHaveAttribute('aria-activedescendant', /.+/)

    // Run axe while suggestion list is open in both dark and light themes
    for (const theme of ['dark', 'light'] as const) {
      await page.evaluate((t) => {
        document.documentElement.setAttribute('data-theme', t)
      }, theme)
      const results = await new AxeBuilder({ page }).analyze()
      const failing = results.violations.filter(
        (v) => v.impact === 'serious' || v.impact === 'critical'
      )
      expect(failing, `axe violations with open suggestion list in ${theme} theme`).toEqual([])
    }

    // Tab accepts sma -> sma() with caret inside and signature line showing sma(x, n)
    await page.keyboard.press('Tab')
    await expect(listbox).toHaveCount(0)
    await expect(editor).toHaveValue('sma()')
    const caretAfterTab = await editor.evaluate((el: HTMLTextAreaElement) => el.selectionStart)
    expect(caretAfterTab).toBe(4)
    await expect(page.locator('.bt-sig-bar')).toContainText('sma(x, n)')
    await expect(page.locator('.bt-sig-arg')).toHaveText('x')

    // Ctrl+Z undoes the accepted suggestion in one step back to "sm"
    await page.keyboard.press('Control+z')
    await expect(editor).toHaveValue('sm')

    // Typing straight on after accepting lands inside the brackets, and ")" steps over the one there
    await editor.fill('')
    await editor.click()
    await page.keyboard.type('sm')
    await page.keyboard.press('Tab')
    await page.keyboard.type('close, 20) > rsi')
    await page.keyboard.press('Tab')
    await page.keyboard.type('close, 14)')
    await expect(editor).toHaveValue('sma(close, 20) > rsi(close, 14)')

    // Enter with an untouched list makes a new line (does not accept)
    await editor.fill('')
    await editor.click()
    await page.keyboard.type('sm')
    await expect(listbox).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(listbox).toHaveCount(0)
    await expect(editor).toHaveValue('sm\n')

    // Escape closes the list and nothing else
    await page.keyboard.type('sm')
    await expect(listbox).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(listbox).toHaveCount(0)
    await expect(editor).toBeFocused()

    // Nothing opens inside a comment
    await editor.fill('')
    await editor.click()
    await page.keyboard.type('# sm')
    await expect(listbox).toHaveCount(0)

    // Ctrl+Space opens suggestions even with 0 characters, and typing then narrows them down
    await editor.fill('')
    await editor.click()
    await page.keyboard.press('Control+Space')
    await expect(listbox).toBeVisible()
    await page.keyboard.type('s')
    await expect(listbox.getByRole('option').first()).toContainText(/^s/)
    // With Shift the arrows select text, and Enter makes a new line
    await page.keyboard.press('Shift+ArrowDown')
    await page.keyboard.press('Shift+Enter')
    await expect(editor).toHaveValue('s\n')

    // A completion that no longer fits is not put in by halves
    const full = '#'.repeat(19_997) + '\n'
    await editor.fill(full)
    await editor.press('Control+End')
    await page.keyboard.type('sm')
    await page.keyboard.press('Tab')
    await expect(editor).toHaveValue(full + 'sm')

    await editor.fill('')
    await page.keyboard.press('Control+Space')
    await expect(listbox).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(listbox).toHaveCount(0)
  })

  test('Portfolio "Test in Backtest" loads 70/30 weights into Blocks editor with total 100% and Undo restores earlier strategy', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,QQQ&view=backtest')
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()

    // Make an edit in Backtest so there is an unsaved earlier strategy to restore via Undo
    await page.getByLabel('Strategy name').fill('Earlier custom strategy')
    await expect(page.getByLabel('Strategy name')).toHaveValue('Earlier custom strategy')

    // Switch to Portfolio tab and set 70/30 weights
    await page.getByRole('tab', { name: 'Portfolio' }).click()
    await expect(page.getByRole('heading', { name: 'Portfolio Weights' })).toBeVisible()

    const spyWeight = page.getByLabel('Weight for SPY')
    const qqqWeight = page.getByLabel('Weight for QQQ')
    await spyWeight.fill('70')
    await qqqWeight.fill('30')
    await qqqWeight.blur()

    // Verify helper note and click "Test in Backtest"
    await expect(
      page.getByText('Opens these weights as a strategy, reset to them each month.')
    ).toBeVisible()
    await page.getByRole('button', { name: 'Test in Backtest' }).click()

    // Backtest tab opens with Blocks editor showing Own weights 70 / 30 and Total: 100%
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()
    await expect(page.getByLabel('Strategy name')).toHaveValue('Portfolio weights')
    await expect(page.locator('.bt-own-weights-total')).toHaveText('Total: 100%')
    await expect(page.locator('.bt-own-weight-row').filter({ hasText: 'SPY' }).locator('input')).toHaveValue('70')
    await expect(page.locator('.bt-own-weight-row').filter({ hasText: 'QQQ' }).locator('input')).toHaveValue('30')

    // Undo toast brings back the earlier strategy
    const undoToast = page.locator('.bt-draft-undo-toast')
    await expect(undoToast).toBeVisible()
    await expect(undoToast).toContainText('Loaded weights from Portfolio.')
    await undoToast.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(page.getByLabel('Strategy name')).toHaveValue('Earlier custom strategy')
  })

  test('builds "Volume above 1.5 times average volume, on any of the last 5 bars" and shows matching script and description', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=backtest')
    await expect(page.getByRole('heading', { name: 'Backtest Strategy' })).toBeVisible()

    // Configure condition 1: volume > 1.5 * volume_sma(20) on any of the last 5 bars
    await page.getByLabel('Condition 1 left value', { exact: true }).selectOption('volume')
    await page.getByLabel('Condition 1 comparison', { exact: true }).selectOption('>')
    await page.getByLabel('Condition 1 right value', { exact: true }).selectOption('volume_sma')

    await page.getByLabel('Multiply', { exact: true }).check()
    const multInput = page.getByLabel('Condition 1 right multiple', { exact: true })
    await expect(multInput).toHaveValue('1.5')

    await page.getByLabel('Over several bars', { exact: true }).check()
    await page.getByLabel('Condition 1 multi-bar mode', { exact: true }).selectOption('any')
    const barsInput = page.getByLabel('Condition 1 bars', { exact: true })
    await barsInput.fill('5')
    await barsInput.press('Enter')

    // Plain-English description matches
    await expect(page.locator('.bt-blocks-summary')).toContainText(
      'volume is above 1.5 × 20-bar average volume on any of the last 5 bars'
    )

    // Generated script preview matches
    await page.getByRole('button', { name: /Generated script/i }).click()
    const preview = page.locator('.bt-script-preview')
    await expect(preview).toBeVisible()
    await expect(preview).toContainText('param("Entry volume average days", 20, 2, 252, 1)')
    await expect(preview).toContainText('entry_vol_avg = sma(volume, vol_avg_days)')
    await expect(preview).toContainText('param("Entry volume average multiple", 1.5, 0.5, 3, 0.05)')
    await expect(preview).toContainText('param("Entry recent bars", 5, 2, 30, 1)')
    await expect(preview).toContainText('enter(any_in(volume > entry_mult * entry_vol_avg, entry_days))')

    // Narrow mobile check at 390px: no horizontal page overflow
    await page.setViewportSize({ width: 390, height: 844 })
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth
    )
    expect(overflow).toBe(false)
  })
})
