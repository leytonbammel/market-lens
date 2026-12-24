import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { mockAllApiRoutes } from './mockApi.ts'

const THEMES = ['dark', 'light'] as const
const VIEWS = [
  {
    id: 'overview',
    url: '/?t=SPY,GLD,TLT,BTC-USD,FRED:DGS10&view=overview',
    waitFor: 'Correlation Matrix',
  },
  {
    id: 'pair',
    url: '/?t=SPY,GLD,TLT,FRED:DGS10&pair=SPY,GLD&view=pair',
    waitFor: 'Engle-Granger Cointegration',
  },
  {
    id: 'scanner',
    url: '/?t=SPY,GLD,TLT,BTC-USD&view=scanner',
    waitFor: 'Lead/Lag Scanner',
  },
  {
    id: 'stats',
    url: '/?t=SPY,GLD,TLT,FRED:DGS10&view=stats',
    waitFor: 'Asset Summary Statistics',
  },
  {
    id: 'portfolio',
    url: '/?t=SPY,GLD,TLT,FRED:DGS10&view=portfolio',
    waitFor: 'Portfolio Weights',
  },
] as const

async function setTheme(page: Page, theme: (typeof THEMES)[number]) {
  await page.emulateMedia({ colorScheme: theme })
  await page.addInitScript((mode) => {
    window.localStorage.setItem(
      'marketlens-state-v1',
      JSON.stringify({ state: { themeMode: mode }, version: 0 })
    )
  }, theme)
}

async function assertNoSeriousViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).analyze()
  const failing = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical'
  )
  const summary = failing.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 5).map((n) => ({
      target: n.target,
      failureSummary: n.failureSummary,
    })),
  }))
  expect(summary, `Serious/critical axe violations on ${label}`).toEqual([])
}

test.describe('Accessibility audit (axe)', () => {
  for (const theme of THEMES) {
    for (const view of VIEWS) {
      test(`${view.id} view passes axe in ${theme} theme`, async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 })
        await setTheme(page, theme)
        await mockAllApiRoutes(page)
        await page.goto(view.url)
        await expect(
          page.getByRole('heading', { name: new RegExp(view.waitFor, 'i') })
        ).toBeVisible()
        if (view.id === 'overview' || view.id === 'pair' || view.id === 'portfolio') {
          await expect(page.locator('.js-plotly-plot').first()).toBeVisible()
        }
        if (view.id === 'portfolio') {
          await page.getByRole('button', { name: 'Minimum variance' }).click()
          await expect(page.locator('#portfolio-holdout')).toBeVisible()
        }
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
        await assertNoSeriousViolations(page, `${view.id} (${theme}, 1440px)`)

        // Also check Overview Stress regime & Table view mode under axe
        if (view.id === 'overview') {
          await page.getByRole('button', { name: 'Table', exact: true }).click()
          await expect(page.locator('.heatmap-grid-table')).toBeVisible()
          await assertNoSeriousViolations(page, `overview table mode (${theme}, 1440px)`)

          await page.getByRole('button', { name: 'Stress', exact: true }).click()
          await expect(page.getByText(/Conditioning on extreme benchmark moves/)).toBeVisible()
          await assertNoSeriousViolations(page, `overview stress mode (${theme}, 1440px)`)
        }
      })
    }

    test(`empty state passes axe in ${theme} theme`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await setTheme(page, theme)
      await mockAllApiRoutes(page)
      await page.goto('/')
      await expect(
        page.getByRole('heading', { name: /Explore market correlations/i })
      ).toBeVisible()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await assertNoSeriousViolations(page, `empty state (${theme}, 1440px)`)
    })
  }

  test('390px mobile views pass axe in both themes', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockAllApiRoutes(page)
    for (const theme of THEMES) {
      await setTheme(page, theme)
      for (const view of [VIEWS[0], VIEWS[3], VIEWS[4]]) {
        await page.goto(view.url)
        await expect(
          page.getByRole('heading', { name: new RegExp(view.waitFor, 'i') })
        ).toBeVisible()
        await assertNoSeriousViolations(page, `${view.id} (${theme}, 390px)`)
      }
    }
  })

  test('heatmap cells are reachable and readable by keyboard and open Pair view on Enter', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD,TLT&view=overview')
    await expect(page.locator('.js-plotly-plot').first()).toBeVisible()

    // Focus the roving-tabindex active cell inside the heatmap grid
    const activeCell = page.locator('.heatmap-grid-table button[tabindex="0"]')
    await expect(activeCell).toHaveCount(1)
    await activeCell.focus()
    await expect(activeCell).toBeFocused()
    await expect(activeCell).toHaveAttribute('aria-label', /SPY versus GLD.*correlation.*observations/i)

    // Visible keyboard readout bar updates as arrows move focus across cells
    const readout = page.locator('.heatmap-cell-readout')
    await expect(readout).toContainText('SPY × GLD')
    await expect(readout).toContainText('ρ =')

    await page.keyboard.press('ArrowRight')
    const movedCell = page.locator('.heatmap-grid-table button[tabindex="0"]')
    await expect(movedCell).toBeFocused()
    await expect(movedCell).toHaveAttribute('aria-label', /SPY versus TLT/i)
    await expect(readout).toContainText('SPY × TLT')

    await page.keyboard.press('ArrowDown')
    await expect(page.locator('.heatmap-grid-table button[tabindex="0"]')).toHaveAttribute(
      'aria-label',
      /GLD versus TLT/i
    )
    await expect(readout).toContainText('GLD × TLT')

    // Pressing Enter opens that pair in Pair view
    await page.keyboard.press('Enter')
    await expect(page.getByRole('tab', { name: /Pair/i })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('heading', { name: /Pair Series: GLD vs TLT/i })).toBeVisible()
  })

  test('every chart provides a text summary and expandable data table alternative', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockAllApiRoutes(page)

    // Overview: Heatmap Table toggle + Performance chart table
    await page.goto('/?t=SPY,GLD,TLT&view=overview')
    await expect(page.locator('.js-plotly-plot').first()).toBeVisible()
    await page.getByRole('button', { name: 'Table', exact: true }).click()
    await expect(page.getByRole('grid', { name: /Correlation Matrix/i })).toBeVisible()

    const perfCard = page.locator('#overview-performance')
    await expect(perfCard.locator('[role="img"]')).toHaveAttribute(
      'aria-label',
      /Normalized performance chart/i
    )
    await expect(perfCard.locator('[role="img"] .sr-only')).toContainText(
      /Normalized performance \(base 100\) for 3 price assets/i
    )
    await perfCard.locator('details.chart-alt summary').click()
    await expect(perfCard.locator('details.chart-alt table tbody tr')).toHaveCount(3)

    // Pair view: Pair Series, Rolling, Scatter, CCF, Cointegration spread all have text + table alternatives
    await page.goto('/?t=SPY,GLD,TLT&pair=SPY,GLD&view=pair')
    await expect(page.locator('.js-plotly-plot').nth(4)).toBeVisible()
    const pairCards = ['#pair-series', '#pair-rolling', '#pair-scatter', '#pair-ccf', '#pair-cointegration']
    for (const selector of pairCards) {
      const card = page.locator(selector)
      await expect(card.locator('[role="img"]').first()).toHaveAttribute('aria-label', /.+/)
      await expect(card.locator('[role="img"] .sr-only').first()).toContainText(/.+/)
      await card.locator('details.chart-alt summary').click()
      await expect(card.locator('details.chart-alt table tbody tr').first()).toBeVisible()
    }
    await assertNoSeriousViolations(page, 'pair view with chart tables expanded')

    // Portfolio view: Growth/Drawdown + Risk Contribution charts have text + table alternatives
    await page.goto('/?t=SPY,GLD,TLT&view=portfolio')
    await expect(page.locator('.js-plotly-plot').first()).toBeVisible()
    for (const selector of ['#portfolio-growth', '#portfolio-risk']) {
      const card = page.locator(selector)
      await expect(card.locator('[role="img"]').first()).toHaveAttribute('aria-label', /.+/)
      await expect(card.locator('[role="img"] .sr-only').first()).toContainText(/.+/)
      await card.locator('details.chart-alt summary').click()
      await expect(card.locator('details.chart-alt table tbody tr').first()).toBeVisible()
    }
    await assertNoSeriousViolations(page, 'portfolio view with chart tables expanded')
  })

  test('chart loading and load failures are not hidden inside an image', async ({ page }) => {
    await mockAllApiRoutes(page)
    let fail = () => {}
    const held = new Promise<void>((resolve) => {
      fail = resolve
    })
    await page.route('**/PlotlyChart*.js', async (route) => {
      await held
      await route.abort()
    })
    await page.goto('/?t=SPY,GLD,TLT&view=overview')
    const hidden = '[role="img"] *, [aria-hidden="true"] *'
    for (const card of ['#overview-matrix', '#overview-performance']) {
      const loading = page.locator(card).getByRole('status').filter({ hasText: 'Loading chart…' })
      await expect(loading).toBeVisible()
      expect(await loading.evaluate((el, sel) => el.matches(sel), hidden)).toBe(false)
    }
    fail()
    for (const card of ['#overview-matrix', '#overview-performance']) {
      const alert = page.locator(card).getByRole('alert')
      await expect(alert).toContainText('Chart failed to load')
      await expect(alert.getByRole('button', { name: 'Reload page' })).toBeVisible()
      expect(await alert.evaluate((el, sel) => el.matches(sel), hidden)).toBe(false)
    }
  })

  test('the heatmap readout is not announced on top of the focused cell', async ({ page }) => {
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD,TLT&view=overview')
    await expect(page.locator('.heatmap-cell-readout')).toBeVisible()
    await expect(page.locator('.heatmap-cell-readout')).not.toHaveAttribute('aria-live', /./)
  })

  test('390px scroll strips leave room for focus rings and fade where they overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockAllApiRoutes(page)
    await page.goto('/?t=SPY,GLD,TLT,BTC-USD,FRED:DGS10&view=portfolio')
    for (const [strip, item] of [
      ['.chips-list', '.ticker-chip'],
      ['.portfolio-toolbar .section-nav-links', '.section-nav-link'],
    ]) {
      const list = page.locator(strip)
      await expect(list.locator(item).nth(3)).toBeVisible()
      const room = await list.evaluate((el, sel) => {
        const items = el.querySelectorAll(sel)
        const box = el.getBoundingClientRect()
        const first = items[0].getBoundingClientRect()
        const start = { top: first.top - box.top, bottom: box.bottom - first.bottom, left: first.left - box.left }
        el.scrollLeft = el.scrollWidth
        const last = items[items.length - 1].getBoundingClientRect()
        const style = getComputedStyle(el)
        return { ...start, right: box.right - last.right, mask: style.maskImage }
      }, item)
      for (const side of [room.top, room.bottom, room.left]) expect(side).toBeGreaterThanOrEqual(4)
      expect(room.right).toBeGreaterThanOrEqual(24) // the last item clears the fade
      expect(room.mask).toContain('linear-gradient')
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
  })
})
