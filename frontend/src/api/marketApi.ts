import { useQuery } from '@tanstack/react-query'

const BASE = '/api'

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`HTTP ${res.status}: ${text}`)
  }
  return res.json()
}

export interface AssetResult {
  ticker: string
  name: string
  type: string
}

export interface CCFResponse {
  lags: Array<{ lag: number; corr: number }>
  n: number
}

export interface CointegrationResult {
  is_cointegrated: boolean
  p_value: number
  interpretation: string
}

export interface PairChartData {
  dates: string[]
  a: (number | null)[]
  b: (number | null)[]
}

export function useAssetSearch(query: string) {
  return useQuery<AssetResult[]>({
    queryKey: ['assetSearch', query],
    queryFn: () => fetchJson(`${BASE}/assets/search?q=${encodeURIComponent(query)}`),
    enabled: query.trim().length >= 1,
    staleTime: 86_400_000,
  })
}

export function useCorrelationMatrix(
  tickers: string[],
  start: string,
  end: string,
  window: number
) {
  return useQuery<Record<string, Record<string, number>>>({
    queryKey: ['correlationMatrix', [...tickers].sort(), start, end, window],
    queryFn: () =>
      fetchJson(
        `${BASE}/correlations/matrix?tickers=${tickers.join(',')}&start=${start}&end=${end}&window=${window}`
      ),
    enabled: tickers.length >= 2,
  })
}

export function usePairChart(
  a: string | null,
  b: string | null,
  start: string,
  end: string
) {
  return useQuery<PairChartData>({
    queryKey: ['pairChart', a, b, start, end],
    queryFn: () =>
      fetchJson(`${BASE}/pairs/chart?a=${encodeURIComponent(a!)}&b=${encodeURIComponent(b!)}&start=${start}&end=${end}`),
    enabled: !!a && !!b,
  })
}

export function useCCF(
  a: string | null,
  b: string | null,
  start: string,
  end: string,
  maxLag = 30
) {
  return useQuery<CCFResponse>({
    queryKey: ['ccf', a, b, start, end, maxLag],
    queryFn: () =>
      fetchJson(
        `${BASE}/pairs/ccf?a=${encodeURIComponent(a!)}&b=${encodeURIComponent(b!)}&start=${start}&end=${end}&max_lag=${maxLag}`
      ),
    enabled: !!a && !!b,
  })
}

export function useCointegration(
  a: string | null,
  b: string | null,
  start: string,
  end: string
) {
  return useQuery<CointegrationResult>({
    queryKey: ['cointegration', a, b, start, end],
    queryFn: () =>
      fetchJson(
        `${BASE}/pairs/cointegration?a=${encodeURIComponent(a!)}&b=${encodeURIComponent(b!)}&start=${start}&end=${end}`
      ),
    enabled: !!a && !!b,
  })
}
