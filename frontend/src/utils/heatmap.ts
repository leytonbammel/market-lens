export interface HeatmapCellCoord {
  row: number
  col: number
}

export interface MatrixLike {
  tickers: string[]
  order?: string[]
  matrix: Record<string, Record<string, number | null>>
}

export function getOrderedTickers(data: MatrixLike | null | undefined): string[] {
  if (!data) return []
  const present = new Set(data.tickers)
  if (Array.isArray(data.order) && data.order.length > 0) {
    const ordered = data.order.filter((t) => present.has(t) && Boolean(data.matrix[t]))
    if (ordered.length > 0) return ordered
  }
  return data.tickers.filter((t) => Boolean(data.matrix[t]))
}

export function getHeatmapCellTextColor(
  value: number | null | undefined,
  neutralTextColor: string
): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return neutralTextColor
  }
  return Math.abs(value) >= 0.45 ? '#ffffff' : neutralTextColor
}

export function moveHeatmapCursor(
  current: HeatmapCellCoord | null,
  key: string,
  size: number
): HeatmapCellCoord | null {
  if (size <= 0) return null
  const row = current ? current.row : 0
  const col = current ? current.col : Math.min(1, size - 1)

  switch (key) {
    case 'ArrowUp':
      return { row: Math.max(0, row - 1), col }
    case 'ArrowDown':
      return { row: Math.min(size - 1, row + 1), col }
    case 'ArrowLeft':
      return { row, col: Math.max(0, col - 1) }
    case 'ArrowRight':
      return { row, col: Math.min(size - 1, col + 1) }
    case 'Home':
      return { row, col: 0 }
    case 'End':
      return { row, col: size - 1 }
    default:
      return current
  }
}
