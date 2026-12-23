import { expect, test, type Page } from '@playwright/test'

const SAMPLE_DATES = [
  '2025-07-01',
  '2025-08-01',
  '2025-09-01',
  '2025-10-01',
  '2025-11-01',
  '2025-12-01',
]

function isRateTicker(ticker: string): boolean {
  return ticker === 'FRED:DGS10' || ticker === 'FRED:T10Y2Y' || ticker === 'FRED:BAMLH0A0HYM2'
}

function isInvestableTicker(ticker: string): boolean {
  return !isRateTicker(ticker) && ticker !== 'FRED:CPIAUCSL'
}

function buildMockMatrix(tickers: string[], windowDays: number) {
  const matrix: Record<string, Record<string, number | null>> = {}
  const changes: Record<string, Record<string, number | null>> = {}
  const observations: Record<string, Record<string, number>> = {}

  for (let i = 0; i < tickers.length; i += 1) {
    const a = tickers[i]
    matrix[a] = {}
    changes[a] = {}
    observations[a] = {}
    for (let j = 0; j < tickers.length; j += 1) {
      const b = tickers[j]
      if (i === j) {
        matrix[a][b] = 1
        changes[a][b] = 0
        observations[a][b] = windowDays
      } else {
        const pairIdx = Math.min(i, j) * 7 + Math.max(i, j)
        const rho = pairIdx % 3 === 0 ? -0.42 : Number((0.25 + ((pairIdx % 5) * 0.14)).toFixed(2))
        const delta = pairIdx % 2 === 0 ? 0.18 : -0.14
        matrix[a][b] = Math.max(-0.95, Math.min(0.95, rho))
        changes[a][b] = delta
        observations[a][b] = windowDays
      }
    }
  }

  return {
    tickers,
    missing: [],
    window: windowDays,
    matrix,
    observations,
    changes,
    order: tickers,
  }
}

async function mockAllApiRoutes(page: Page) {
  await page.route('**/api/**', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace(/^\/api/, '')
    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      })

    if (path === '/assets/load' && req.method() === 'POST') {
      const payload = req.postDataJSON() as { tickers?: string[] } | null
      const tickers = payload?.tickers ?? []
      return json({ jobs: [], fresh: tickers })
    }

    if (path === '/assets/jobs') {
      return json([])
    }

    if (path === '/assets/upload' && req.method() === 'GET') {
      return json([])
    }

    if (path === '/assets/coverage') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      return json(
        tickers.map((ticker) => ({
          ticker,
          first: '2024-01-02',
          last: '2025-12-01',
          rows: 480,
        }))
      )
    }

    if (path === '/assets/search') {
      return json([
        { ticker: 'SPY', name: 'SPDR S&P 500 ETF Trust', type: 'ETF' },
        { ticker: 'GLD', name: 'SPDR Gold Shares', type: 'ETF' },
      ])
    }

    if (path === '/correlations/matrix') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const windowDays = Number(url.searchParams.get('window') ?? '90') || 90
      return json(buildMockMatrix(tickers, windowDays))
    }

    if (path === '/correlations/diversification') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const priceCount = tickers.filter(isInvestableTicker).length
      return json({
        avg_corr: priceCount >= 2 ? 0.24 : null,
        effective_bets: priceCount >= 2 ? Number(Math.max(1.5, priceCount * 0.68).toFixed(2)) : null,
        n_assets: priceCount,
        reason: priceCount >= 2 ? null : 'too_few_assets',
      })
    }

    if (path === '/correlations/stress') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const benchmark = url.searchParams.get('benchmark') ?? 'SPY'
      const mock = buildMockMatrix(tickers, 45)
      return json({
        benchmark,
        benchmark_kind: isRateTicker(benchmark) ? 'rate' : 'price',
        benchmark_first: '2025-07-01',
        benchmark_last: '2025-12-01',
        stress_direction: 'fall',
        threshold: -0.015,
        n_stress: 25,
        n_calm: 225,
        tickers,
        excluded: [],
        stress: mock.matrix,
        calm: mock.matrix,
        observations: { stress: mock.observations, calm: mock.observations },
        reason: null,
        note: 'Conditioning on extreme benchmark moves can bias correlations upward.',
      })
    }

    if (path === '/correlations/leadlag') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const pairs =
        tickers.length >= 2
          ? [
              {
                leader: tickers[0],
                follower: tickers[1],
                lag: 2,
                corr: 0.31,
                n: 240,
                significant: true,
              },
            ]
          : []
      return json({
        pairs,
        tested: Math.max(1, (tickers.length * (tickers.length - 1)) / 2),
        significant_total: pairs.length,
      })
    }

    if (path === '/assets/stats') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      return json(
        tickers.map((ticker, idx) => {
          const rate = isRateTicker(ticker)
          const investable = isInvestableTicker(ticker)
          const totalReturn = rate ? null : Number((0.24 - idx * 0.07).toFixed(3))
          return {
            ticker,
            kind: rate ? 'rate' : 'price',
            investable,
            observations: 250,
            start: '2025-01-02',
            end: '2025-12-01',
            last: rate ? 4.25 : 100 + idx * 25,
            total_return: totalReturn,
            ann_return: totalReturn,
            ann_vol: rate ? 0.45 : 0.14 + idx * 0.03,
            sharpe: investable ? Number((1.1 - idx * 0.2).toFixed(2)) : null,
            max_drawdown: investable ? Number((-0.05 - idx * 0.02).toFixed(3)) : null,
            change: rate ? 0.35 : 12.5,
          }
        })
      )
    }

    if (path === '/assets/series') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const body: Record<string, unknown> = {}
      tickers.forEach((ticker, idx) => {
        const rate = isRateTicker(ticker)
        body[ticker] = {
          kind: rate ? 'rate' : 'price',
          investable: isInvestableTicker(ticker),
          dates: SAMPLE_DATES,
          index: rate
            ? [4.1, 4.2, 4.15, 4.3, 4.22, 4.25]
            : SAMPLE_DATES.map((_, dIdx) => Number((100 + dIdx * (3 - idx * 0.4)).toFixed(2))),
          drawdown: rate ? null : [0, -0.01, -0.03, -0.02, -0.01, 0],
        }
      })
      return json(body)
    }

    if (path === '/pairs/chart') {
      const a = url.searchParams.get('a') ?? 'SPY'
      const b = url.searchParams.get('b') ?? 'GLD'
      return json({
        dates: SAMPLE_DATES,
        a: [100, 102, 105, 104, 108, 112],
        b: isRateTicker(b) ? [4.1, 4.15, 4.2, 4.18, 4.22, 4.25] : [100, 101, 99, 103, 106, 107],
        a_kind: isRateTicker(a) ? 'rate' : 'price',
        b_kind: isRateTicker(b) ? 'rate' : 'price',
      })
    }

    if (path === '/pairs/rolling') {
      return json({
        dates: SAMPLE_DATES,
        corr: [0.42, 0.48, 0.51, 0.45, 0.55, 0.6],
        beta: [0.85, 0.91, 0.88, 0.94, 0.97, 1.02],
      })
    }

    if (path === '/pairs/scatter') {
      const a = url.searchParams.get('a') ?? 'SPY'
      const b = url.searchParams.get('b') ?? 'GLD'
      return json({
        points: SAMPLE_DATES.map((date, idx) => ({
          date,
          x: Number((-0.02 + idx * 0.008).toFixed(4)),
          y: Number((-0.015 + idx * 0.007).toFixed(4)),
        })),
        beta: 0.88,
        alpha: 0.0004,
        r2: 0.64,
        n: SAMPLE_DATES.length,
        x_label: `${b} return`,
        y_label: `${a} return`,
      })
    }

    if (path === '/pairs/ccf') {
      return json({
        lags: [
          { lag: -2, corr: 0.08 },
          { lag: -1, corr: 0.14 },
          { lag: 0, corr: 0.52 },
          { lag: 1, corr: 0.26 },
          { lag: 2, corr: 0.11 },
        ],
        n: 240,
        bound: 0.126,
        threshold: 0.126,
        best: { lag: 0, corr: 0.52 },
      })
    }

    if (path === '/pairs/cointegration') {
      return json({
        is_cointegrated: false,
        p_value: 0.32,
        interpretation: 'No strong evidence of cointegration in this window.',
        hedge_ratio: 0.92,
        intercept: 0.14,
        half_life: null,
        spread: {
          dates: SAMPLE_DATES,
          z: [-0.8, -0.3, 0.4, 1.1, 0.6, -0.2],
        },
      })
    }

    if (path === '/portfolio') {
      const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
      const usable = tickers.filter(isInvestableTicker)
      const excluded = tickers
        .filter((t) => !isInvestableTicker(t))
        .map((ticker) => ({ ticker, reason: 'not_investable' }))
      const w = usable.length > 0 ? 1 / usable.length : 0
      const weights: Record<string, number> = {}
      const riskContribution: Record<string, number> = {}
      usable.forEach((t) => {
        weights[t] = w
        riskContribution[t] = w
      })
      return json({
        dates: SAMPLE_DATES,
        index: [100, 102.4, 104.1, 103.5, 107.2, 110.4],
        drawdown: [0, 0, 0, -0.006, 0, 0],
        ann_return: 0.142,
        ann_vol: 0.118,
        sharpe: 1.2,
        max_drawdown: -0.042,
        risk_contribution: riskContribution,
        excluded,
        weights,
        reason: null,
        limited_by: null,
        end_limited_by: null,
        stale_in_last_period: [],
        frequency: 'daily',
        frequency_limited_by: null,
      })
    }

    return json({ detail: `Unmocked endpoint: ${path}` }, 404)
  })
}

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
})
