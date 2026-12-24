import { expect, test } from '@playwright/test'
import { isApiUrl, mockAllApiRoutes } from './mockApi.ts'

// The first visit can make Vite bundle dependencies and reload the page.
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: 'http://127.0.0.1:4174' })
  await mockAllApiRoutes(page)
  await page.goto('/?t=SPY,GLD&view=overview')
  await expect(page.locator('.js-plotly-plot').first()).toBeVisible({ timeout: 25_000 })
  await page.close()
})

test('first load works when StrictMode runs effects twice', async ({ page }) => {
  await mockAllApiRoutes(page)
  const posted: string[][] = []
  await page.route(
    (url) => isApiUrl(url) && url.pathname.endsWith('/assets/load'),
    async (route) => {
      const { tickers } = route.request().postDataJSON() as { tickers: string[] }
      posted.push(tickers)
      await new Promise((resolve) => setTimeout(resolve, 200))
      await route.fulfill({ status: 200, json: { jobs: [], fresh: tickers } }).catch(() => {})
    }
  )
  await page.goto('/?t=SPY,GLD&view=stats')
  for (const ticker of ['SPY', 'GLD']) {
    await expect(page.locator('.ticker-chip', { hasText: ticker })).toContainText('OK')
  }
  await expect(page.getByRole('button', { name: /Retry all/i })).toHaveCount(0)
  // The discarded first run must not queue every job a second time.
  expect(posted).toEqual([['SPY', 'GLD']])
})

test('the dev proxy reports a stopped backend as 502, not as a server error', async ({ request }) => {
  expect((await request.get('/api/health')).status()).toBe(502)
})
