import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { mockAllApiRoutes, SAMPLE_DATES, SAMPLE_HOLDOUT, sampleCalendarReturns } from './mockApi.ts'

async function runSmokeFlow(page: Page, viewport: { width: number; height: number }) {
  const consoleErrors: string[] = []
  const pageErrors: string[] = []

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text())
    }
  })
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  await page.setViewportSize(viewport)
  await mockAllApiRoutes(page)
  await page.goto('/')
  await page.evaluate(() => {
    window.localStorage.clear()
  })
  await page.reload()

  // 1. Empty state renders
  await expect(
    page.getByRole('heading', { name: /Explore market correlations/i })
  ).toBeVisible()

  // Desktop-only: header stays on a single row at 1440px & More menu is keyboard accessible
  if (viewport.width >= 1440) {
    const headerRow = page.locator('.header-row')
    const box = await headerRow.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.height).toBeLessThanOrEqual(48)

    const childBoxes = await headerRow.locator(':scope > *').evaluateAll((els) =>
      els.map((el) => {
        const rect = el.getBoundingClientRect()
        return { top: rect.top, bottom: rect.bottom }
      })
    )
    const minTop = Math.min(...childBoxes.map((b) => b.top))
    const maxBottom = Math.max(...childBoxes.map((b) => b.bottom))
    expect(maxBottom - minTop).toBeLessThanOrEqual(44)

    const moreBtn = page.getByRole('button', { name: 'More actions' })
    await moreBtn.focus()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('button', { name: /Import CSV/i })).toBeFocused()
    await page.keyboard.press('End')
    await expect(page.getByRole('button', { name: /Watchlists/i })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByPlaceholder(/Add tickers first|Watchlist name/i)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(moreBtn).toBeFocused()

    // Opening Import CSV from More restores focus to More trigger after close
    await moreBtn.click()
    await page.getByRole('button', { name: /Import CSV/i }).click()
    await expect(page.getByRole('heading', { name: /Import CSV/i })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(moreBtn).toBeFocused()

    // Opening Keyboard shortcuts from More restores focus to More trigger after close
    await moreBtn.click()
    await page.getByRole('button', { name: /Keyboard shortcuts/i }).click()
    await expect(page.getByRole('heading', { name: /Keyboard Shortcuts/i })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(moreBtn).toBeFocused()
  }

  // 2. Apply a preset from empty state
  await page.getByRole('button', { name: /Cross-Asset/i }).first().click()

  // 3. Overview view renders Summary card, Heatmap, Pair Insights, Performance with content
  await expect(page.getByRole('tab', { name: /Overview/i })).toHaveAttribute('aria-selected', 'true')
  const summaryCard = page.locator('.summary-card')
  await expect(summaryCard).toBeVisible()
  await expect(summaryCard.locator('.summary-item')).toHaveCount(5)
  await expect(page.getByRole('heading', { name: 'Correlation Matrix' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Pair Insights' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Performance' })).toBeVisible()
  await expect(page.locator('.insight-tile .insight-value').first()).toBeVisible()
  await expect(page.locator('.js-plotly-plot').first()).toBeVisible()

  // 4. Click a pair button in the Summary card -> switches to Pair view and renders charts/metrics
  await summaryCard.locator('.summary-pair-btn').first().click()
  await expect(page.getByRole('tab', { name: /Pair/i })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: /Rolling .*Correlation & Beta/i })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Return Scatter/i })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Cross-Correlation/i })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Engle-Granger Cointegration/i })).toBeVisible()
  await expect(page.getByText(/No strong evidence of cointegration/i)).toBeVisible()
  await expect(page.locator('.js-plotly-plot').nth(4)).toBeVisible()

  // 5. Scanner view renders lead/lag table rows
  await page.getByRole('tab', { name: /Scanner/i }).click()
  await expect(page.getByRole('tab', { name: /Scanner/i })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: /Lead\/Lag Scanner/i })).toBeVisible()
  await expect(page.locator('table tbody tr').first()).toBeVisible()

  // 6. Stats view renders asset statistics table rows
  await page.getByRole('tab', { name: /Stats/i }).click()
  await expect(page.getByRole('tab', { name: /Stats/i })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: /Asset Summary Statistics/i })).toBeVisible()
  await expect(page.locator('table tbody tr').first()).toBeVisible()

  // 7. Portfolio view renders metrics and charts
  await page.getByRole('tab', { name: /Portfolio/i }).click()
  await expect(page.getByRole('tab', { name: /Portfolio/i })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: /Portfolio Weights/i })).toBeVisible()
  await expect(page.getByText('+14.2%')).toBeVisible()
  await expect(page.locator('.js-plotly-plot').first()).toBeVisible()

  expect(consoleErrors, `Console errors at ${viewport.width}px`).toEqual([])
  expect(pageErrors, `Page errors at ${viewport.width}px`).toEqual([])
}

test.describe('MarketLens smoke suite', () => {
  test('renders empty state, preset, and all five views at 1440px', async ({ page }) => {
    await runSmokeFlow(page, { width: 1440, height: 900 })
  })

  test('renders empty state, preset, and all five views at 390px', async ({ page }) => {
    await runSmokeFlow(page, { width: 390, height: 844 })
  })

  test('monthly portfolio values are shown as months, with stale assets named', async ({ page }) => {
    await mockAllApiRoutes(page)
    await page.route('**/api/portfolio?*', async (route) => {
      await route.fulfill({
        json: {
          dates: SAMPLE_DATES,
          index: [100, 102, 104, 103, 107, 110],
          drawdown: [0, 0, 0, -0.01, 0, 0],
          calendar_returns: sampleCalendarReturns([0.02, 0.0196, -0.0096, 0.0388, 0.028]),
          ann_return: 0.1,
          ann_vol: 0.1,
          sharpe: 1,
          max_drawdown: -0.01,
          risk_contribution: { SPY: 0.5, GLD: 0.5 },
          excluded: [],
          weights: { SPY: 0.5, GLD: 0.5 },
          reason: null,
          limited_by: null,
          end_limited_by: null,
          stale_in_last_period: [{ ticker: 'GLD', last: '2025-12-05' }],
          frequency: 'monthly',
          frequency_limited_by: 'SPY',
          benchmark: null,
          data_version: 'mock-v1',
        },
      })
    })
    await page.goto('/?t=SPY,GLD&view=portfolio')
    await expect(page.getByText('Actual period: Jul 2025 to Dec 2025 (6 common months)')).toBeVisible()
    await expect(page.getByText(/value for Dec 2025 uses older prices: GLD \(last 2025-12-05\)/)).toBeVisible()
    const plot = page.locator('.ml-plot-wrap--portfolio')
    await expect(async () => {
      for (const x of [300, 320]) await plot.locator('.nsewdrag').first().hover({ position: { x, y: 50 } })
      await expect(plot.locator('.hoverlayer')).toContainText(/[A-Z][a-z]{2} 2025/, { timeout: 500 })
    }).toPass({ timeout: 10_000 })
    await expect(plot.locator('.hoverlayer')).not.toContainText(/\d, 2025/)
  })

  test('the portfolio benchmark is loaded on demand and can be changed', async ({ page }) => {
    await mockAllApiRoutes(page)
    const loads: string[][] = []
    let qqqFails = true
    await page.route('**/api/assets/load', (route) => {
      const { tickers } = route.request().postDataJSON() as { tickers: string[] }
      loads.push(tickers)
      return tickers.includes('QQQ') && qqqFails
        ? route.fulfill({ status: 400, json: { detail: 'no QQQ today' } })
        : route.fulfill({ json: { jobs: [], fresh: tickers } })
    })
    await page.goto('/?t=GLD,TLT&view=overview')
    await expect(page.locator('.ticker-chip', { hasText: 'TLT' })).toContainText('OK')
    expect(loads).toEqual([['GLD', 'TLT']])

    await page.getByRole('tab', { name: /Portfolio/i }).click()
    await expect(page.getByText('Beta to SPY')).toBeVisible()
    await expect(page.getByText('0.62')).toBeVisible()
    await expect(page.getByText('+2.1%')).toBeVisible()
    await expect(page.getByText('8.4%', { exact: true })).toBeVisible()
    await expect(page.locator('.ml-plot-wrap--portfolio .legendtext')).toHaveText([
      'Portfolio (base 100)',
      'SPY',
    ])
    expect(loads.slice(1)).toEqual([['SPY']])

    await page.getByLabel('Benchmark').selectOption('QQQ')
    await expect(page).toHaveURL(/[?&]bench_p=QQQ(?:&|$)/)
    const failure = page.getByRole('alert').filter({ hasText: 'QQQ failed to load' })
    await expect(failure).toBeVisible()
    await expect(page.locator('.ml-plot-wrap--portfolio')).toBeVisible() // the portfolio stays
    qqqFails = false
    await failure.getByRole('button', { name: 'Retry' }).click()
    await expect(failure).toHaveCount(0)
    await page.reload()
    await expect(page.getByText('Beta to QQQ')).toBeVisible()
  })

  test('weight presets fill in the weights and say what they are fitted to', async ({ page }) => {
    await mockAllApiRoutes(page)
    await page.goto('/?t=GLD,TLT,FRED:DGS10&view=portfolio')
    await page.getByRole('button', { name: 'Minimum variance' }).click()
    await expect(page.getByLabel('Weight for GLD')).toHaveValue('70')
    await expect(page.getByLabel('Weight for TLT')).toHaveValue('30')
    await expect(page.getByLabel('Weight for FRED:DGS10')).toHaveValue('0')
    const basis = page.getByText(/Minimum variance, fitted to 105 daily returns, 2025-07-01 to 2025-12-01/)
    await expect(basis).toBeVisible()
    // FRED:DGS10 is already listed in the portfolio Excluded banner, so it is not duplicated here.
    await expect(basis).not.toContainText('Set to 0: FRED:DGS10')
    await expect(page.getByText(/Omitted from portfolio:.*FRED:DGS10/)).toHaveCount(1)
    await expect(page.getByText(/not investment advice\./i).first()).toBeVisible()
    await expect(page).toHaveURL(/[?&]w_p=70,30,0(?:&|$)/)

    const flattering = page.getByText(/fitted in-sample, which flatters/)
    await expect(flattering).toBeVisible()
    await page.getByRole('button', { name: '1Y', exact: true }).click()
    await expect(flattering).toHaveCount(0) // another range than the weights were fitted to
    await expect(basis).toBeVisible()

    // An edit makes it the user's own mix.
    await page.getByLabel('Weight for GLD').fill('50')
    await expect(basis).toHaveCount(0)

    // An answer that arrives after a newer edit is dropped.
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/api/portfolio/preset?*', async (route) => {
      await held
      await route.fallback().catch(() => {})
    })
    await page.getByRole('button', { name: 'Inverse volatility' }).click()
    await expect(page.getByRole('button', { name: 'Calculating…' })).toBeDisabled()
    await page.getByLabel('Weight for GLD').fill('10')
    release()
    await expect(page.getByRole('button', { name: 'Inverse volatility' })).toBeEnabled()
    await expect(page).toHaveURL(/[?&]w_p=10,30,0(?:&|$)/)
    await expect(page.getByLabel('Weight for GLD')).toHaveValue('10')
  })

  test('calendar returns and drawdown show the benchmark beside the portfolio', async ({ page }) => {
    await mockAllApiRoutes(page)
    await page.goto('/?t=GLD,TLT&view=portfolio')
    const card = page.getByRole('region', { name: 'Calendar Returns' })
    await expect(card.getByRole('columnheader')).toHaveText(['Month', 'Portfolio', 'SPY', 'Diff (pp)'])
    await expect(card.locator('tbody tr')).toHaveCount(5)
    await expect(card.getByText('Portfolio and SPY, 5 months, newest first')).toBeVisible()
    // The benchmark has no value for the newest month.
    await expect(card.locator('tbody tr').first().locator('td')).toHaveText([
      'Dec 2025 partial',
      '+3.0%',
      '—',
      '—',
    ])
    await expect(card.locator('tbody tr').nth(4).locator('td')).toHaveText([
      'Aug 2025',
      '+2.4%',
      '+1.0%',
      '+1.4',
    ])
    await expect(card.getByText('A dash means SPY has no return for about the same dates.')).toBeVisible()
    await page.setViewportSize({ width: 390, height: 844 })
    const hidden = () =>
      card.locator('.table-scroll').evaluate((el) => el.scrollWidth - el.clientWidth)
    await expect.poll(hidden).toBe(0) // every column fits on a phone
    await card.getByRole('button', { name: 'Yearly' }).click()
    await expect(card.locator('tbody tr')).toHaveCount(1)
    await expect(card.locator('tbody tr td').first()).toHaveText('2025 partial')
    await expect(card.getByText('Portfolio and SPY, 1 year, newest first')).toBeVisible()
    // SPY ends a month before the portfolio here.
    await expect(card.getByText(/Diff compares both between SPY's dates/)).toBeVisible()

    await page.getByRole('button', { name: 'Drawdown', exact: true }).click()
    await expect(page.locator('.ml-plot-wrap--portfolio .legendtext')).toHaveText([
      'Portfolio drawdown',
      'SPY',
    ])
    await expect(page.getByText(/SPY drawdown counts from its highest value since 2025-07-01/)).toBeVisible()
  })

  test('the holdout check compares a preset with equal weight, or says why it cannot', async ({
    page,
  }) => {
    await mockAllApiRoutes(page)
    await page.goto('/?t=GLD,TLT&view=portfolio')
    const holdout = page.getByRole('region', { name: 'Holdout check' })
    await expect(page.getByLabel('Weight for GLD')).toHaveValue('50')
    await expect(holdout).toHaveCount(0)
    await page.getByRole('button', { name: 'Minimum variance' }).click()
    await expect(holdout).toContainText('Refitted to the first 73 returns (2025-07-01 to 2025-10-10)')
    await expect(holdout).toContainText('not the weights applied above')
    await expect(holdout.getByRole('row', { name: /Max drawdown/ })).toHaveText(
      /-2\.1%\s*-4\.5%/
    )
    await expect(holdout).toContainText('beat equal weight on return in 1 of 2 tests')
    const splits = holdout.getByRole('table', { name: 'Walk-forward tests' }).locator('tbody tr')
    await expect(splits).toHaveCount(2)
    await expect(splits.first()).toHaveText(
      /2025-09-12 to 2025-10-21\s*\+1\.2%\s*\+0\.9%\s*7\.0%\s*11\.0%/
    )
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await holdout.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.setViewportSize({ width: 1280, height: 720 })
    await page.getByRole('button', { name: '1Y', exact: true }).click()
    await expect(holdout).toHaveCount(0) // about another range

    await page.route('**/api/portfolio/preset?*', (route) =>
      route.fulfill({
        json: {
          method: 'inverse_volatility',
          weights: { GLD: 0.4, TLT: 0.6 },
          excluded: [],
          reason: null,
          start: '2025-11-03',
          end: '2025-12-01',
          observations: 20,
          frequency: 'daily',
          limited_by: null,
          note: 'In-sample.',
          data_version: 'mock-v1',
          holdout: {
            ...SAMPLE_HOLDOUT,
            reason: 'too_few_test',
            needed: 10,
            test: { start: '2025-11-21', end: '2025-12-01', observations: 6 },
            preset: null,
            equal_weight: null,
            walk_forward: null,
          },
        },
      })
    )
    await page.getByRole('button', { name: 'Inverse volatility' }).click()
    await expect(holdout).toContainText('the last 30% has 6 returns, and the test needs 10')
    await expect(holdout.getByRole('table')).toHaveCount(0)
  })

  test('preset labels survive view switches, mark partly in-sample, and flag changed data', async ({
    page,
  }) => {
    await mockAllApiRoutes(page)
    let presetVersion = 'ver-aaa111'
    let portfolioVersion = 'ver-aaa111'
    let portfolioDates = ['2025-01-01', ...SAMPLE_DATES] // earlier start than preset's 2025-07-01

    await page.route('**/api/portfolio/preset?*', async (route) => {
      await route.fulfill({
        json: {
          method: new URL(route.request().url()).searchParams.get('method'),
          weights: { GLD: 0.7, TLT: 0.3 },
          excluded: [],
          reason: null,
          start: '2025-07-01',
          end: '2025-12-01',
          observations: 105,
          frequency: 'daily',
          limited_by: null,
          note: 'In-sample.',
          data_version: presetVersion,
          holdout: null,
        },
      })
    })
    await page.route('**/api/portfolio?*', async (route) => {
      await route.fulfill({
        json: {
          dates: portfolioDates,
          index: portfolioDates.map((_, i) => 100 + i * 2),
          drawdown: portfolioDates.map(() => 0),
          calendar_returns: { monthly: [], yearly: [] },
          ann_return: 0.142,
          ann_vol: 0.118,
          sharpe: 1.2,
          max_drawdown: -0.042,
          risk_contribution: { GLD: 0.6, TLT: 0.4 },
          excluded: [],
          weights: { GLD: 0.7, TLT: 0.3 },
          reason: null,
          limited_by: null,
          end_limited_by: null,
          stale_in_last_period: [],
          frequency: 'daily',
          frequency_limited_by: null,
          benchmark: null,
          data_version: portfolioVersion,
        },
      })
    })

    await page.goto('/?t=GLD,TLT&view=portfolio')
    await page.getByRole('button', { name: 'Minimum variance' }).click()

    // (1) Displayed portfolio starts earlier than preset's fit start -> Partly in-sample
    await expect(page.locator('.notice-banner-tag', { hasText: 'Partly in-sample' })).toBeVisible()
    await expect(page.getByText(/fitted partly in-sample/i)).toBeVisible()
    await expect(page.getByText(/fitted in-sample, which flatters/)).toHaveCount(0)

    // (2) Survives view switch (Portfolio -> Overview -> Portfolio)
    await page.getByRole('tab', { name: /Overview/i }).click()
    await expect(page.getByRole('tab', { name: /Overview/i })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('tab', { name: /Portfolio/i }).click()
    await expect(page.locator('.notice-banner-tag', { hasText: 'Partly in-sample' })).toBeVisible()
    await expect(page.getByText(/Minimum variance, fitted to 105 daily returns/)).toBeVisible()

    // (3) Switching to another date range with a different data_version does NOT show stale-weights banner
    portfolioVersion = 'ver-other-range'
    await page.getByRole('button', { name: '1Y', exact: true }).click()
    await expect(page.locator('.notice-banner-tag', { hasText: 'Other range' })).toBeVisible()
    await expect(
      page.getByText('Data or currency changed since these weights were fitted - reapply.')
    ).toHaveCount(0)

    // Back to original range (2Y) where a fresh portfolio fetch has a new data_version -> shows stale-weights banner
    portfolioVersion = 'ver-bbb222'
    portfolioDates = SAMPLE_DATES
    await page.getByRole('button', { name: '2Y', exact: true }).click()
    await page.getByLabel('Benchmark').selectOption('QQQ')
    await expect(
      page.getByText('Data or currency changed since these weights were fitted - reapply.')
    ).toBeVisible()

    // Reapply when preset returns a newer data_version (ver-ccc333) with the SAME weights:
    // PortfolioView must refetch /portfolio so the banner clears.
    presetVersion = 'ver-ccc333'
    portfolioVersion = 'ver-ccc333'
    await page.getByRole('button', { name: 'Reapply' }).click()
    await expect(
      page.getByText('Data or currency changed since these weights were fitted - reapply.')
    ).toHaveCount(0)
    // Now dates match SAMPLE_DATES (2025-07-01 to 2025-12-01) -> In-sample
    await expect(page.locator('.notice-banner-tag', { hasText: /^In-sample$/ })).toBeVisible()
    await expect(page.getByText(/fitted in-sample, which flatters/)).toBeVisible()
  })

  test('Enter leaves the choice open when only FRED series match', async ({ page }) => {
    await mockAllApiRoutes(page)
    await page.route('**/api/assets/search?*', (route) =>
      route.fulfill({ json: [{ ticker: 'FRED:CPIAUCSL', name: 'CPI (Inflation)', type: 'macro' }] })
    )
    await page.goto('/')
    const search = page.getByRole('combobox', { name: /Search ticker/i })
    await search.fill('inflation')
    await search.press('Enter')
    const option = page.getByRole('option', { name: /FRED:CPIAUCSL/ })
    await expect(option).toHaveAttribute('aria-selected', 'true') // the results have arrived
    await expect(page).not.toHaveURL(/[?&]t=/)
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]t=FRED(:|%3A)CPIAUCSL/)
  })

  test('a queued Enter does not add a loose FRED search result, but adds an id typed in full', async ({
    page,
  }) => {
    await mockAllApiRoutes(page)
    await page.route('**/api/assets/search?*', (route) =>
      route.fulfill({ json: [{ ticker: 'FRED:UNRATE', name: 'Unemployment Rate', type: 'macro' }] })
    )
    await page.goto('/')
    const search = page.getByRole('combobox', { name: /Search ticker/i })
    await search.fill('unemployment')
    await search.press('Enter')
    await expect(page.getByRole('option', { name: /FRED:UNRATE/ })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await expect(page).not.toHaveURL(/[?&]t=/)

    await search.fill('fred:unrate')
    await search.press('Enter')
    await expect(page).toHaveURL(/[?&]t=FRED(:|%3A)UNRATE/)
    await expect(page.locator('.ticker-chip[title*="Unemployment Rate"]')).toBeVisible()
  })

  test.describe('while FRED is slow', () => {
    const asset = (ticker: string, name = ticker) => ({ ticker, name, type: 'x' })

    /** Answers the search without FRED at once, the complete one when the result is called. */
    async function mockSlowFred(page: Page, quick: object[], complete: object[]) {
      let release = () => {}
      const released = new Promise<void>((resolve) => (release = resolve))
      await mockAllApiRoutes(page)
      await page.route('**/api/assets/search?*', async (route) => {
        const isQuick = new URL(route.request().url()).searchParams.get('fred') === 'false'
        if (!isQuick) await released
        await route.fulfill({ json: isQuick ? quick : complete })
      })
      await page.goto('/')
      await expect(page.getByRole('combobox', { name: /Search ticker/i })).toBeVisible()
      return release
    }
    const unrate = asset('FRED:UNRATE', 'Unemployment Rate')

    test('tickers show at once and late results leave the highlighted row in place', async ({
      page,
    }) => {
      const [a, b, c] = ['AAA', 'BBB', 'CCC'].map((t) => asset(t))
      const release = await mockSlowFred(page, [a, b, c], [a, unrate, b, c])
      const search = page.getByRole('combobox', { name: /Search ticker/i })
      await search.fill('unemployment rate')
      const options = page.getByRole('listbox', { name: 'Asset search results' }).getByRole('option')
      await expect(options).toHaveText([/^AAA/, /^BBB/, /^CCC/])
      await expect(page.getByText('Searching FRED…')).toBeVisible()
      await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
      await search.press('ArrowDown')
      const before = await options.nth(1).boundingBox()
      release()
      await expect(options).toHaveText([/^AAA/, /^BBB/, /^FRED:UNRATE/, /^CCC/])
      await expect(page.getByText('Searching FRED…')).toHaveCount(0)
      await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
      expect(await options.nth(1).boundingBox()).toEqual(before)
      await search.press('Enter')
      await expect(page).toHaveURL(/[?&]t=BBB&/)
    })

    test('a queued Enter waits for FRED when the query may be a FRED id', async ({ page }) => {
      const unh = asset('UNH', 'UnitedHealth')
      const release = await mockSlowFred(page, [unh], [unrate, unh])
      const search = page.getByRole('combobox', { name: /Search ticker/i })
      await search.fill('unrate')
      await search.press('Enter')
      const option = page.getByRole('option', { name: /UNH/ })
      await expect(option).toHaveAttribute('aria-selected', 'false')
      await search.press('Enter') // still nothing to add
      release()
      const first = page.getByRole('option').first()
      await expect(first).toContainText('FRED:UNRATE')
      await expect(first).toHaveAttribute('aria-selected', 'true')
      await expect(page).not.toHaveURL(/[?&]t=/)
      await search.press('Enter')
      await expect(page).toHaveURL(/[?&]t=FRED(:|%3A)UNRATE/)
    })

    test('a queued fred: id is added when FRED answers', async ({ page }) => {
      const release = await mockSlowFred(page, [], [unrate])
      const search = page.getByRole('combobox', { name: /Search ticker/i })
      await search.fill('fred:unrate')
      await search.press('Enter')
      await expect(page.getByText('Searching…')).toBeVisible()
      release()
      await expect(page).toHaveURL(/[?&]t=FRED(:|%3A)UNRATE/)
    })

    test('a queued Enter does not wait for FRED when nothing can come first', async ({ page }) => {
      await mockSlowFred(page, [asset('ZZZ'), asset('SPY')], [])
      const search = page.getByRole('combobox', { name: /Search ticker/i })
      await search.fill('spy')
      await search.press('Enter')
      await expect(page).toHaveURL(/[?&]t=SPY&/)
      await search.fill('s&p 500')
      await search.press('Enter')
      await expect(page).toHaveURL(/[?&]t=SPY(,|%2C)ZZZ&/)
    })

    test('the arrow keys replace a queued Enter', async ({ page }) => {
      const [a, b] = ['AAPL', 'APLE'].map((t) => asset(t))
      const release = await mockSlowFred(page, [a, b], [a, b, unrate])
      const search = page.getByRole('combobox', { name: /Search ticker/i })
      await search.fill('apple')
      await search.press('Enter')
      await expect(page.getByRole('option')).toHaveCount(2)
      await search.press('ArrowDown')
      await search.press('ArrowDown')
      release()
      await expect(page.getByRole('option')).toHaveCount(3)
      await expect(page).not.toHaveURL(/[?&]t=/)
      await search.press('Enter')
      await expect(page).toHaveURL(/[?&]t=APLE&/)
    })

    test('the command palette keeps its highlighted row too', async ({ page }) => {
      const [a, b] = [asset('AAA', 'Rate A'), asset('BBB', 'Rate B')]
      const release = await mockSlowFred(page, [a, b], [a, unrate, b])
      await page.keyboard.press('Control+k')
      const input = page.getByRole('combobox', { name: /Type a command/ })
      const options = page.getByRole('listbox', { name: /palette results/ }).getByRole('option')
      const highlighted = options.and(page.locator('[aria-selected="true"]'))
      await input.fill('unemployment rate')
      await expect(options).toHaveCount(2)
      await expect(highlighted).toContainText('Add AAA')
      release()
      await expect(options).toHaveText([/^Add AAA/, /^Add FRED:UNRATE/, /^Add BBB/])
      await expect(highlighted).toContainText('Add AAA')

      // A loose match is no default while a FRED id could still come first.
      await input.fill('unrate')
      await expect(options.first()).toContainText('FRED:UNRATE')
      await expect(highlighted).toContainText('FRED:UNRATE')
      await input.press('Enter')
      await expect(page).toHaveURL(/[?&]t=FRED(:|%3A)UNRATE/)
    })

    test('the command palette waits for FRED before a loose match is the default', async ({
      page,
    }) => {
      const unh = asset('UNH', 'UnitedHealth')
      const release = await mockSlowFred(page, [unh], [unrate, unh])
      await page.keyboard.press('Control+k')
      const input = page.getByRole('combobox', { name: /Type a command/ })
      await input.fill('unrate')
      const options = page.getByRole('listbox', { name: /palette results/ }).getByRole('option')
      await expect(options).toHaveText([/^Add UNH/])
      await expect(options.first()).toHaveAttribute('aria-selected', 'false')
      await input.press('Enter')
      release()
      await expect(options).toHaveText([/^Add FRED:UNRATE/, /^Add UNH/])
      await expect(options.first()).toHaveAttribute('aria-selected', 'true')
      await expect(page).not.toHaveURL(/[?&]t=/)
    })

    test('the command palette never prefers a watchlist to a typed fred: id', async ({ page }) => {
      await page.addInitScript(() => {
        const saved = { id: 'w1', name: 'Macro', tickers: ['FRED:UNRATE', 'GLD'] }
        localStorage.setItem('marketlens-watchlists-v1', JSON.stringify([saved]))
      })
      const release = await mockSlowFred(page, [], [unrate])
      await page.keyboard.press('Control+k')
      const input = page.getByRole('combobox', { name: /Type a command/ })
      const options = page.getByRole('listbox', { name: /palette results/ }).getByRole('option')
      await input.fill('fred:unrate')
      await expect(options).toHaveText([/Load watchlist: Macro/])
      await page.waitForTimeout(400) // past the debounce, when the default row used to be fixed
      await expect(options.first()).toHaveAttribute('aria-selected', 'false')
      await input.press('Enter')
      await expect(page).not.toHaveURL(/[?&]t=/)
      release()
      await expect(options.first()).toContainText('Add FRED:UNRATE')
      await expect(options.first()).toHaveAttribute('aria-selected', 'true')
      await input.press('Enter')
      await expect(page).toHaveURL(/[?&]t=FRED(:|%3A)UNRATE&/)
    })

    test('the command palette leaves the choice open when only a watchlist holds the fred: id', async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const saved = { id: 'w1', name: 'Macro', tickers: ['FRED:UNRATE', 'GLD'] }
        localStorage.setItem('marketlens-watchlists-v1', JSON.stringify([saved]))
      })
      const release = await mockSlowFred(page, [], [])
      release()
      await page.keyboard.press('Control+k')
      const input = page.getByRole('combobox', { name: /Type a command/ })
      await input.fill('fred:unrate')
      const option = page.getByRole('option', { name: /Load watchlist: Macro/ })
      await expect(option).toBeVisible()
      await expect(page.getByText('Searching tickers…')).toHaveCount(0)
      await input.press('Enter')
      await expect(page).not.toHaveURL(/[?&]t=/)
      await input.press('ArrowDown')
      await input.press('Enter')
      await expect(page).toHaveURL(/[?&]t=FRED(:|%3A)UNRATE,GLD&/)
    })

    test('the command palette waits for a fred: id that a built-in series only starts with', async ({
      page,
    }) => {
      const release = await mockSlowFred(page, [], [asset('FRED:DGS1', '1-Year Yield')])
      await page.keyboard.press('Control+k')
      const input = page.getByRole('combobox', { name: /Type a command/ })
      await input.fill('fred:dgs1')
      const options = page.getByRole('listbox', { name: /palette results/ }).getByRole('option')
      await expect(options.first()).toContainText('FRED:DGS10')
      await expect(options.first()).toHaveAttribute('aria-selected', 'false')
      release()
      await expect(options.first()).toContainText('FRED:DGS11-Year')
      await expect(options.first()).toHaveAttribute('aria-selected', 'true')
      await input.press('Enter')
      await expect(page).toHaveURL(/[?&]t=FRED(:|%3A)DGS1&/)
    })
  })

  test('a name that could not be looked up is asked for again', async ({ page }) => {
    await mockAllApiRoutes(page)
    let down = true
    await page.route('**/api/assets/search?q=ZZZ', (route) =>
      down
        ? route.fulfill({ status: 503, json: { detail: 'down' } })
        : route.fulfill({ json: [{ ticker: 'ZZZ', name: 'Sleep Holdings', type: 'etf' }] })
    )
    const failed = page.waitForResponse('**/api/assets/search?q=ZZZ')
    await page.goto('/?t=ZZZ,GLD')
    await failed
    down = false
    await page.getByRole('button', { name: 'Remove GLD' }).click()
    await expect(page.locator('.ticker-chip[title*="Sleep Holdings"]')).toBeVisible()
  })

  test('Enter adds the first match even before the results arrive', async ({ page }) => {
    await mockAllApiRoutes(page)
    await page.goto('/')
    await page.keyboard.press('/')
    await page.keyboard.type('/spy') // a second "/" is not part of a symbol
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/[?&]t=SPY&/)

    // Escape leaves the search field, so the single-key shortcuts work again.
    await page.keyboard.press('Escape')
    await expect(page.getByRole('combobox', { name: /Search ticker/i })).not.toBeFocused()
    await page.keyboard.press('4')
    await expect(page.getByRole('tab', { name: /Stats/i })).toHaveAttribute('aria-selected', 'true')
  })

  test('header does not wrap past two rows at 768px', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/')

    const headerRow = page.locator('.header-row')
    const box = await headerRow.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.height).toBeLessThanOrEqual(88)

    // Count distinct visual rows across visible header controls
    const rowTops = await page
      .locator('.header-row .brand, .header-row .search-box, .header-row .header-actions, .header-row .control-group')
      .evaluateAll((els) => {
        const tops = els.map((el) => Math.round(el.getBoundingClientRect().top))
        const rows: number[] = []
        for (const t of tops) {
          if (!rows.some((r) => Math.abs(r - t) <= 10)) rows.push(t)
        }
        return rows.length
      })
    expect(rowTops).toBeLessThanOrEqual(2)
  })

  test('watchlists save and restore portfolio weights, and all-zero weights update footer and URL', async ({
    page,
  }) => {
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=portfolio&w_p=70,30')

    const spyInput = page.getByLabel('Weight for SPY')
    const gldInput = page.getByLabel('Weight for GLD')
    await expect(spyInput).toHaveValue('70')
    await expect(gldInput).toHaveValue('30')

    // Save watchlist with 70/30 weights
    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('button', { name: /Watchlists/i }).click()
    await page.getByPlaceholder(/Watchlist name/i).fill('Weighted Mix')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByText('Saved "Weighted Mix"')).toBeVisible()
    await page.keyboard.press('Escape')

    // Zero out both weights -> footer and URL reflect all-zero weights
    await spyInput.fill('0')
    await spyInput.blur()
    await gldInput.fill('0')
    await gldInput.blur()

    await expect(page.getByText('Not renormalised (all zero)')).toBeVisible()
    await expect(page).toHaveURL(/[?&]w_p=0,0(?:&|$)/)

    // Reloading the all-zero share link keeps the weights at 0
    await page.reload()
    await expect(page.getByLabel('Weight for SPY')).toHaveValue('0')
    await expect(page.getByLabel('Weight for GLD')).toHaveValue('0')
    await expect(page.getByText('Not renormalised (all zero)')).toBeVisible()

    // Loading the saved watchlist restores 70/30 weights
    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('button', { name: /Watchlists/i }).click()
    await page.locator('.watchlist-load-btn', { hasText: 'Weighted Mix' }).click()
    await expect(page.getByLabel('Weight for SPY')).toHaveValue('70')
    await expect(page.getByLabel('Weight for GLD')).toHaveValue('30')
    await expect(page.getByText('Renormalised to 100%')).toBeVisible()
  })

  test('recovers automatically after a backend outage without Retry all', async ({ page }) => {
    await mockAllApiRoutes(page)
    let loadFailures = 3
    let matrixFailures = 3
    await page.route('**/api/assets/load', async (route) => {
      if (loadFailures > 0) {
        loadFailures -= 1
        return route.fulfill({ status: 503, json: { detail: 'restarting' } })
      }
      const payload = route.request().postDataJSON() as { tickers?: string[] } | null
      return route.fulfill({ status: 200, json: { jobs: [], fresh: payload?.tickers ?? [] } })
    })
    await page.route('**/api/correlations/matrix?*', async (route) => {
      if (matrixFailures > 0) {
        matrixFailures -= 1
        return route.fulfill({ status: 503, json: { detail: 'restarting' } })
      }
      return route.fallback()
    })

    await page.goto('/?t=SPY,GLD&view=overview')
    // Shows retrying status during outage, then recovers automatically past the old 4s cutoff
    await expect(page.locator('.ticker-chip').first()).toContainText(/Retrying|Loading/)
    await expect(page.locator('.ticker-chip', { hasText: 'SPY' })).toContainText('OK', {
      timeout: 20_000,
    })
    await expect(page.locator('.js-plotly-plot').first()).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: /Retry all/i })).toHaveCount(0)
  })

  test('a ticker removed during an outage is not requested again, and loads when added back', async ({
    page,
  }) => {
    await mockAllApiRoutes(page)
    let down = true
    const bodies: string[][] = []
    await page.route('**/api/assets/load', async (route) => {
      const { tickers } = route.request().postDataJSON() as { tickers: string[] }
      bodies.push(tickers)
      if (down) return route.fulfill({ status: 503, json: { detail: 'restarting' } })
      return route.fulfill({ status: 200, json: { jobs: [], fresh: tickers } })
    })

    await page.goto('/?t=SPY,GLD&view=stats')
    await expect(page.locator('.ticker-chip', { hasText: 'GLD' })).toContainText('Retrying')
    await page.getByRole('button', { name: 'Remove GLD', exact: true }).click()
    const seen = bodies.length
    await expect.poll(() => bodies.length, { timeout: 15_000 }).toBeGreaterThan(seen + 1)
    expect(bodies.slice(seen)).toEqual(bodies.slice(seen).map(() => ['SPY']))

    // With nothing left to load, the requests stop.
    await page.getByRole('button', { name: 'Remove SPY', exact: true }).click()
    const stopped = bodies.length
    await page.waitForTimeout(9000)
    expect(bodies.length).toBe(stopped)

    down = false
    await page.locator('.search-box input').fill('GLD')
    await page.getByRole('option', { name: /SPDR Gold Shares/ }).click()
    await expect(page.locator('.ticker-chip', { hasText: 'GLD' })).toContainText('OK')
    expect(bodies.slice(stopped)).toEqual([['GLD']])
  })

  test('a server that keeps failing with 500 shows errors instead of loading forever', async ({
    page,
  }) => {
    await mockAllApiRoutes(page)
    let posts = 0
    await page.route('**/api/assets/load', (route) => {
      posts += 1
      return route.fulfill({ status: 500, body: 'Internal Server Error' })
    })
    await page.route('**/api/correlations/matrix?*', (route) =>
      route.fulfill({ status: 500, body: 'Internal Server Error' })
    )
    await page.goto('/?t=SPY,GLD&view=overview')
    await expect(page.locator('.ticker-chip', { hasText: 'SPY' })).toContainText('Error', {
      timeout: 15_000,
    })
    expect(posts).toBe(3)
    await expect(page.getByText(/HTTP 500/).first()).toBeVisible()
  })

  test('a load that keeps timing out is not sent forever', async ({ page }) => {
    await page.clock.install()
    await mockAllApiRoutes(page)
    let posts = 0
    await page.route('**/api/assets/load', () => {
      posts += 1 // never answered
    })
    await page.goto('/?t=SPY,GLD&view=stats')
    const chip = page.locator('.ticker-chip', { hasText: 'SPY' })
    for (let sent = 1; sent <= 3; sent += 1) {
      await expect.poll(() => posts).toBe(sent)
      await page.clock.runFor(15_100)
      if (sent < 3) {
        await expect(chip).toContainText('Retrying')
        await page.clock.runFor(4_100)
      }
    }
    await expect(chip).toContainText('Error')
    await page.clock.runFor(60_000)
    expect(posts).toBe(3)
  })

  test('disclosures expand calculation details without hiding warnings, section links target cards, and More menu fits 390px', async ({
    page,
  }) => {
    await mockAllApiRoutes(page)
    await page.goto('/?t=GLD,TLT,FRED:DGS10&view=portfolio')

    // Section navigation targets exist in Portfolio view
    const nav = page.getByRole('navigation', { name: 'Portfolio sections' })
    await expect(nav.getByRole('link', { name: 'Weights' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Growth & Benchmark' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Calendar' })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'Risk' })).toBeVisible()
    await expect(page.locator('#portfolio-weights')).toBeVisible()
    await expect(page.locator('#portfolio-growth')).toBeVisible()
    await expect(page.locator('#portfolio-calendar')).toBeVisible()
    await expect(page.locator('#portfolio-risk')).toBeVisible()

    // Disclosures start closed, then reveal secondary calculation text on click
    const weightsCard = page.locator('#portfolio-weights')
    const disclosure = weightsCard.locator('details.method-disclosure')
    await expect(disclosure).not.toHaveAttribute('open', '')
    await expect(
      weightsCard.getByText(/Inverse volatility and Minimum variance \(long-only\) are in-sample/)
    ).toBeVisible()
    await expect(page.getByText(/Before trading costs, financing, or cash\./)).toBeVisible()
    await disclosure.locator('summary').click()
    await expect(disclosure).toHaveAttribute('open', '')
    await expect(disclosure).toContainText('Zero-weight assets do not shorten the common history.')

    // Section jump moves focus to the target card
    await nav.getByRole('link', { name: 'Risk' }).click()
    await expect(page.locator('#portfolio-risk')).toBeFocused()

    // Applying a preset sets aria-pressed, adds the Holdout link, and renders Holdout check card
    const minVarBtn = page.getByRole('button', { name: 'Minimum variance' })
    await minVarBtn.click()
    await expect(minVarBtn).toHaveAttribute('aria-pressed', 'true')
    await expect(nav.getByRole('link', { name: 'Holdout' })).toBeVisible()
    await expect(page.locator('#portfolio-holdout')).toBeVisible()

    // Scanner and Cointegration caveats stay visible outside disclosures
    await page.getByRole('tab', { name: /Scanner/i }).click()
    await expect(
      page.getByText(/1-obs leads can reflect differing market close times/)
    ).toBeVisible()
    await page.getByRole('tab', { name: /Pair/i }).click()
    await page.getByRole('button', { name: /Inspect/i }).click()
    await expect(page.getByText(/In-sample residual; historical statistical measure/)).toBeVisible()

    // Wider headers show the date controls themselves, so they have no Range toggle
    for (const width of [1440, 768]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(page.getByRole('button', { name: '1Y', exact: true })).toBeVisible()
      await expect(page.locator('.header-range-toggle')).toBeHidden()
    }

    // At 390px, header collapses date/window controls behind a keyboard-accessible Range toggle
    await page.setViewportSize({ width: 390, height: 844 })
    const headerBox = await page.locator('.app-header').boundingBox()
    expect(headerBox).not.toBeNull()
    expect(headerBox!.height).toBeLessThanOrEqual(160)

    const rangeToggle = page.locator('.header-range-toggle')
    await expect(rangeToggle).toBeVisible()
    await expect(rangeToggle).toHaveAttribute('aria-expanded', 'false')
    await expect(rangeToggle).toContainText('2Y · 90d')
    await expect(page.getByRole('button', { name: '1Y', exact: true })).toBeHidden()

    await rangeToggle.focus()
    await page.keyboard.press('Enter')
    await expect(rangeToggle).toHaveAttribute('aria-expanded', 'true')
    const oneYearBtn = page.getByRole('button', { name: '1Y', exact: true })
    await expect(oneYearBtn).toBeVisible()
    await oneYearBtn.click()
    await expect(rangeToggle).toContainText('1Y · 90d')

    await oneYearBtn.focus()
    await page.keyboard.press('Escape')
    await expect(rangeToggle).toHaveAttribute('aria-expanded', 'false')
    await expect(rangeToggle).toBeFocused()
    await expect(oneYearBtn).toBeHidden()

    // The panel precedes its toggle in the DOM, so opening it by keyboard moves focus into it
    const rangePanel = page.locator('.header-range-panel')
    for (const key of ['Enter', 'Space']) {
      await page.keyboard.press(key)
      await expect(rangeToggle).toHaveAttribute('aria-expanded', 'true')
      await expect(rangePanel).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(rangePanel.locator('.segmented-btn').first()).toBeFocused()
      await expect(rangeToggle).toContainText('1Y · 90d')

      // Escape also closes it from the toggle, which Tab reaches after the last control
      for (let i = 0; i < 25; i += 1) {
        if (await rangeToggle.evaluate((el) => el === document.activeElement)) break
        await page.keyboard.press('Tab')
      }
      await expect(rangeToggle).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(rangeToggle).toHaveAttribute('aria-expanded', 'false')
      await expect(rangeToggle).toBeFocused()
    }

    // More menu popover stays inside the 390px viewport
    await page.getByRole('button', { name: 'More actions' }).click()
    const popover = page.locator('.more-menu-popover')
    await expect(popover).toBeVisible()
    const box = await popover.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)

    // At 390px, ticker chips and section nav stay compact on single scrollable rows without page overflow
    await page.keyboard.press('Escape')
    const chipsListBox = await page.locator('.chips-list').boundingBox()
    expect(chipsListBox).not.toBeNull()
    expect(chipsListBox!.height).toBeLessThanOrEqual(42)
    const sectionNavBox = await page.locator('.section-nav').first().boundingBox()
    expect(sectionNavBox).not.toBeNull()
    expect(sectionNavBox!.height).toBeLessThanOrEqual(46)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
  })

  test('calendar returns shows a clear Show all cue at 390px and printable portfolio report keeps all caveats', async ({
    page,
  }) => {
    const monthly = Array.from({ length: 18 }, (_, i) => {
      const year = 2024 + Math.floor(i / 12)
      const month = (i % 12) + 1
      const mm = String(month).padStart(2, '0')
      return {
        period: `${year}-${mm}`,
        start: `${year}-${mm}-01`,
        end: `${year}-${mm}-28`,
        return: Number((((i % 5) - 1.5) * 0.015).toFixed(4)),
        partial: i === 17,
      }
    })
    const yearly = [
      { period: '2024', start: '2024-01-01', end: '2024-12-31', return: 0.12, partial: false },
      { period: '2025', start: '2025-01-01', end: '2025-06-28', return: 0.04, partial: true },
    ]

    await mockAllApiRoutes(page)
    await page.route('**/api/portfolio?*', async (route) => {
      await route.fulfill({
        json: {
          dates: SAMPLE_DATES,
          index: [100, 102, 104, 103, 107, 110],
          drawdown: [0, 0, 0, -0.01, 0, 0],
          calendar_returns: { monthly, yearly },
          ann_return: 0.1,
          ann_vol: 0.1,
          sharpe: 1,
          max_drawdown: -0.01,
          risk_contribution: { GLD: 0.55, TLT: 0.45 },
          excluded: [{ ticker: 'FRED:DGS10', reason: 'not_investable' }],
          weights: { GLD: 0.5, TLT: 0.5 },
          reason: null,
          limited_by: null,
          end_limited_by: null,
          stale_in_last_period: [],
          frequency: 'daily',
          frequency_limited_by: null,
          benchmark: {
            ticker: 'SPY',
            dates: SAMPLE_DATES,
            index: [100, 101.5, 103, 102.5, 106, 108],
            drawdown: [0, 0, 0, -0.005, 0, 0],
            calendar_returns: {
              monthly: monthly.map((row) => ({ ...row, portfolio_return: row.return })),
              yearly: yearly.map((row) => ({ ...row, portfolio_return: row.return })),
            },
            ann_return: 0.09,
            beta: 0.72,
            tracking_difference: 0.01,
            tracking_error: 0.04,
            frequency: 'daily',
            stale_in_last_period: [],
            reason: null,
          },
          data_version: 'mock-v1',
        },
      })
    })

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/?t=GLD,TLT,FRED:DGS10&view=portfolio')

    const calendarCard = page.locator('#portfolio-calendar')
    await expect(calendarCard).toBeVisible()

    // Collapsed to 12 visible rows with an explicit cue and Show all button at 390px
    await expect(calendarCard.locator('tbody tr:visible')).toHaveCount(12)
    await expect(calendarCard.getByText('Showing 12 of 18 months')).toBeVisible()
    const toggleBtn = calendarCard.getByRole('button', { name: 'Show all 18 months' })
    await expect(toggleBtn).toBeVisible()
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false')

    await toggleBtn.click()
    await expect(calendarCard.locator('tbody tr:visible')).toHaveCount(18)
    await expect(calendarCard.getByText('Showing all 18 months')).toBeVisible()
    await expect(calendarCard.getByRole('button', { name: 'Show latest 12' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )

    // Collapse again so we can verify print mode reveals all 18 rows even when collapsed
    await calendarCard.getByRole('button', { name: 'Show latest 12' }).click()
    await expect(calendarCard.locator('tbody tr:visible')).toHaveCount(12)

    // Apply a preset so in-sample notice and Holdout check are active
    await page.getByRole('button', { name: 'Minimum variance' }).click()
    await expect(page.locator('#portfolio-holdout')).toBeVisible()

    await expect(page.locator('#portfolio-growth .main-svg').first()).toBeVisible()
    // The page must have its printed form when window.print() is called, not some time later
    await page.evaluate(() => {
      const target = window as unknown as { __printed: unknown[] }
      target.__printed = []
      window.print = () => {
        const svg = document.querySelector<SVGElement>('#portfolio-growth .main-svg')
        target.__printed.push({
          open: document.querySelectorAll('.portfolio-view details[open]').length,
          width: svg?.getAttribute('width'),
          background: svg?.style.background,
        })
      }
    })
    await page.getByRole('button', { name: 'Print report' }).click()
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __printed: unknown[] }).__printed))
      .toEqual([{ open: 4, width: '640', background: 'rgb(255, 255, 255)' }])
    await expect(page.locator('.portfolio-view details[open]')).toHaveCount(0)

    // Under print media: report header shows, chrome hides, all caveats and all 18 calendar rows show
    await page.emulateMedia({ media: 'print' })
    await expect(page.locator('.portfolio-print-header')).toBeVisible()
    await expect(page.locator('.portfolio-print-header')).toContainText(
      'MarketLens — Portfolio Report'
    )
    await expect(page.locator('.app-header')).toBeHidden()
    await expect(page.getByRole('navigation', { name: 'Workspace views' })).toHaveCount(0)
    await expect(page.locator('.portfolio-toolbar')).toBeHidden()

    // All caveats stay visible: Excluded notice, in-sample warning, Holdout caveats, and expanded MethodDisclosures
    await expect(page.getByText(/Omitted from portfolio:/)).toBeVisible()
    await expect(
      page.getByText(/Inverse volatility and Minimum variance \(long-only\) are in-sample/)
    ).toBeVisible()
    await expect(page.getByText(/Before trading costs, financing, or cash\./)).toBeVisible()
    await expect(page.locator('#portfolio-holdout')).toBeVisible()
    await expect(
      page.getByText('Zero-weight assets do not shorten the common history.')
    ).toBeVisible()
    await expect(
      page.getByText(/Each return runs from the last value of the previous month/)
    ).toBeVisible()
    // Collapsed calendar rows expand automatically in print
    await expect(calendarCard.locator('tbody tr:visible')).toHaveCount(18)

    await page.emulateMedia({ media: 'screen' })
  })

  test('print mode hides Retry buttons across cards and notices', async ({ page }) => {
    await mockAllApiRoutes(page)
    await page.route('**/api/portfolio?*', (route) =>
      route.fulfill({ status: 400, json: { detail: 'Portfolio service failed' } })
    )
    await page.route('**/api/assets/currencies?*', (route) =>
      route.fulfill({ status: 400, json: { detail: 'Currency lookup failed' } })
    )
    await page.goto('/?t=SPY,GLD&view=portfolio')

    const retryButtons = page.locator('button', { hasText: /^Retry$/ })
    await expect(retryButtons).toHaveCount(4, { timeout: 10_000 })
    for (let i = 0; i < 4; i += 1) {
      await expect(retryButtons.nth(i)).toBeVisible()
    }

    await page.emulateMedia({ media: 'print' })
    for (let i = 0; i < 4; i += 1) {
      await expect(retryButtons.nth(i)).toBeHidden()
    }
    await page.emulateMedia({ media: 'screen' })
  })

  test('printing from the dark theme shows light charts that fit the page, then restores them', async ({
    page,
  }) => {
    await mockAllApiRoutes(page)
    await page.route('**/api/assets/load', (route) =>
      route.fulfill({ json: { jobs: [{ ticker: 'GLD', job_id: 'g' }], fresh: ['TLT'] } })
    )
    await page.route('**/api/assets/jobs?*', (route) =>
      route.fulfill({ json: [{ job_id: 'g', state: 'error', detail: 'Yahoo is down' }] })
    )
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.goto('/?t=GLD,TLT&view=portfolio')
    const chart = page.locator('#portfolio-growth .main-svg').first()
    const readChart = () =>
      chart.evaluate((el) => [el.getAttribute('width'), (el as SVGElement).style.background])
    await expect(chart).toBeVisible()
    // The chips are not printed, so the header repeats their warnings
    await expect(page.locator('.portfolio-print-header')).toContainText(
      'the latest load failed for GLD'
    )
    const before = await readChart()
    expect(before[1]).toBe('rgb(25, 25, 25)')

    // As the browser does it: the page is captured once the promise callbacks have run
    const printed = await page.evaluate(async () => {
      window.dispatchEvent(new Event('beforeprint'))
      for (let i = 0; i < 100; i++) await Promise.resolve()
      const svg = document.querySelector<SVGElement>('#portfolio-growth .main-svg')
      return {
        width: svg?.getAttribute('width'),
        background: svg?.style.background,
        open: document.querySelectorAll('.portfolio-view details[open]').length,
      }
    })
    expect(printed).toEqual({ width: '640', background: 'rgb(255, 255, 255)', open: 4 })

    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await expect.poll(readChart).toEqual(before)
    await expect(page.locator('.portfolio-view details[open]')).toHaveCount(0)

    // Notices are left out while new results load, so no report can be printed then
    const printButton = page.getByRole('button', { name: 'Print report' })
    await expect(printButton).toBeEnabled()
    await page.route('**/api/portfolio?*', () => {}) // never answered
    await page.getByLabel('Weight for GLD').fill('90')
    await expect(printButton).toBeDisabled()
    await expect(page.locator('.portfolio-print-header')).toContainText('for the previous settings')
  })
})

for (const width of [1440, 390]) {
  test(`mixed currencies are announced and can be converted at ${width}px`, async ({ page }) => {
    const requests: string[] = []
    const loaded: string[] = []
    page.on('request', (req) => {
      requests.push(req.url())
      if (req.url().endsWith('/api/assets/load')) loaded.push(...req.postDataJSON().tickers)
    })
    await page.setViewportSize({ width, height: 900 })
    await mockAllApiRoutes(page)

    await page.goto('/?t=SPY,GLD&range=1Y&w=90&view=stats')
    await expect(page.getByRole('table')).toBeVisible()
    await expect(page.locator('.currency-notice')).toHaveCount(0)

    // The default benchmark alone makes a yen basket a mixed comparison.
    await page.goto('/?t=7203.T&range=1Y&w=90&view=portfolio')
    const notice = page.locator('.currency-notice')
    await expect(notice).toContainText('Mixed currencies')
    await expect(notice).toContainText('JPY (7203.T), USD (SPY)')
    const plain = requests.filter((url) => url.includes('/api/portfolio?'))
    expect(plain.length).toBeGreaterThan(0)
    expect(plain.every((url) => !url.includes('base='))).toBe(true)

    await notice.getByLabel('Show in').selectOption('USD')
    await expect(notice).toContainText('In USD')
    await expect(notice).toContainText('7203.T (JPY)')
    await expect.poll(() => loaded.includes('JPYUSD=X')).toBe(true)
    await expect
      .poll(() => requests.some((url) => /api\/portfolio\?.*&base=USD/.test(url)))
      .toBe(true)
    await expect(page).toHaveURL(/cur=USD/)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)

    // The report must say which currency it is in.
    await page.emulateMedia({ media: 'print' })
    await expect(notice).toBeVisible()
    await expect(page.locator('.portfolio-print-header')).toContainText('Prices converted to USD')
    await page.emulateMedia({ media: 'screen' })

    // An empty choice goes back to prices as quoted.
    await notice.getByLabel('Show in').selectOption('')
    await expect(notice).toContainText('Mixed currencies')
    await expect(page).not.toHaveURL(/cur=/)
  })
}

test('a failed exchange rate is reported with a retry', async ({ page }) => {
  await mockAllApiRoutes(page)
  await page.route('**/api/assets/load', async (route) => {
    const { tickers } = route.request().postDataJSON() as { tickers: string[] }
    const failing = tickers.filter((t) => t.endsWith('=X'))
    await route.fulfill({
      json: {
        jobs: failing.map((ticker) => ({ ticker, job_id: ticker })),
        fresh: tickers.filter((t) => !failing.includes(t)),
      },
    })
  })
  await page.route('**/api/assets/jobs*', (route) =>
    route.fulfill({ json: [{ job_id: 'JPYUSD=X', state: 'error', detail: 'Yahoo failed' }] })
  )
  await page.goto('/?t=SPY,7203.T&range=1Y&w=90&view=stats&cur=USD')
  const alert = page.locator('.currency-notice').getByRole('alert')
  await expect(alert).toContainText('JPYUSD=X')
  await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible()
})

test('series that are not converted are named on screen, in print and in the export', async ({
  page,
}) => {
  await mockAllApiRoutes(page)
  const notice = page.locator('.currency-notice')

  await page.goto('/?t=SPY,^VIX&range=1Y&w=90&view=stats')
  await expect(page.getByRole('table')).toBeVisible()
  await expect(notice).toHaveCount(0)

  await page.goto('/?t=SPY,^STOXX50E&range=1Y&w=90&view=stats')
  await expect(notice).toContainText('The currency of ^STOXX50E is not known')

  await page.goto('/?t=SPY,^N225&range=1Y&w=90&view=portfolio&cur=USD')
  await expect(notice).toContainText('^N225 (index points, returns stay in JPY)')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.portfolio-print-header')).toContainText(
    'Prices converted to USD, except ^N225 (index points, returns stay in JPY)'
  )
  await page.emulateMedia({ media: 'screen' })

  await page.goto('/?t=SPY,^N225&range=1Y&w=90&view=overview&cur=USD')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export matrix as CSV' }).click()
  const csv = await readFile(await (await download).path(), 'utf8')
  expect(csv).toContain('base currency USD')
})

test('currencies that cannot be loaded are reported with a retry', async ({ page }) => {
  await mockAllApiRoutes(page)
  let broken = true
  await page.route('**/api/assets/currencies?*', (route) =>
    broken ? route.fulfill({ status: 400, json: { detail: 'no' } }) : route.fallback()
  )
  const notice = page.locator('.currency-notice')
  const alert = notice.getByRole('alert')

  await page.goto('/?t=SPY,7203.T&range=1Y&w=90&view=stats&cur=USD')
  await expect(alert).toContainText('could not be loaded')
  await expect(notice).not.toContainText('Loading')
  await notice.getByLabel('Show in').selectOption('')
  await expect(alert).toContainText('could not be loaded')

  broken = false
  await alert.getByRole('button', { name: 'Retry' }).click()
  await expect(notice).toContainText('Mixed currencies')
  await expect(alert).toHaveCount(0)
})

for (const width of [1440, 390]) {
  test(`every Sharpe ratio can be taken over the T-bill at ${width}px`, async ({ page }) => {
    const loaded: string[] = []
    page.on('request', (req) => {
      if (req.url().endsWith('/api/assets/load')) loaded.push(...req.postDataJSON().tickers)
    })
    await page.setViewportSize({ width, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD&view=portfolio')
    const growth = page.locator('#portfolio-growth')
    const holdout = page.locator('#portfolio-holdout')
    await expect(growth).toContainText('Sharpe (rf = 0)')
    await page.getByRole('button', { name: 'Minimum variance' }).click()
    await expect(holdout).toContainText('Sharpe (rf = 0)')
    expect(loaded).not.toContain('FRED:DTB3')

    await page.getByLabel('Risk-free rate').selectOption('tbill')
    await expect(growth).toContainText('Sharpe (rf = 4.3% US T-bill)')
    await expect(growth).toContainText('+0.84')
    await expect(holdout).toContainText('Sharpe (rf = 4.3% US T-bill)') // the weights stay applied
    await expect(page.getByText('Sharpe (rf = 0)')).toHaveCount(0)
    await expect.poll(() => loaded).toContain('FRED:DTB3')
    await expect(page.locator('.ticker-chip')).toHaveCount(2)
    await expect(page).toHaveURL(/[?&]rf=tbill/)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)

    await page.emulateMedia({ media: 'print' })
    await expect(page.locator('.risk-free-notice')).toContainText('FRED:DTB3')
    await expect(page.getByLabel('Risk-free rate')).toBeHidden()
    await page.emulateMedia({ media: 'screen' })

    await page.reload()
    await expect(growth).toContainText('Sharpe (rf = 4.3% US T-bill)')
    await page.getByRole('tab', { name: /Stats/ }).click()
    await expect(page.getByText(/Sharpe over the US T-bill, rf = 4\.3%/)).toBeVisible()
    await page.getByLabel('Risk-free rate').selectOption('')
    await expect(page.getByText(/Sharpe assumes rf = 0/)).toBeVisible()
    await expect(page).not.toHaveURL(/rf=/)
  })
}

test('the T-bill rate says that it is in dollars, and that it could not be loaded', async ({
  page,
}) => {
  await mockAllApiRoutes(page)
  const forced: string[] = []
  await page.route('**/api/assets/load', (route) => {
    const { tickers, force } = route.request().postDataJSON()
    if (force) forced.push(...tickers)
    const isBill = tickers.includes('FRED:DTB3')
    const jobs = isBill ? [{ ticker: 'FRED:DTB3', job_id: 'b' }] : []
    return route.fulfill({ json: { jobs, fresh: isBill ? [] : tickers } })
  })
  await page.route('**/api/assets/jobs?*', (route) =>
    route.fulfill({ json: [{ job_id: 'b', state: 'error', detail: 'FRED_API_KEY is not set' }] })
  )
  await page.goto('/?t=7203.T,SPY&view=stats&rf=tbill')
  const notice = page.locator('.risk-free-notice')
  await expect(notice).toContainText('US dollar rate, but these returns are not in dollars: 7203.T (JPY)')
  await expect(notice).toContainText('Loading')
  await expect(notice).toContainText('FRED:DTB3 failed to load: FRED_API_KEY is not set. Older')
  await notice.getByRole('button', { name: 'Retry' }).click()
  await expect.poll(() => forced).toEqual(['FRED:DTB3'])
})
