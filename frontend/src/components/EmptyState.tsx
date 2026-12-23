import React from 'react'
import { useMarketStore } from '../store/useMarketStore.ts'
import { THEMED_PRESETS } from '../utils/presets.ts'

export default function EmptyState() {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const replaceTickers = useMarketStore((s) => s.replaceTickers)

  const hasOne = selectedTickers.length === 1

  return (
    <section className="onboarding" aria-label="Get started">
      <div className="onboarding-header">
        <h1 className="onboarding-title">Explore market correlations &amp; lead-lag structure</h1>
        <p className="onboarding-lead">
          {hasOne
            ? `You have selected ${selectedTickers[0]}. Add at least one more asset from search or pick a preset basket below to build a correlation matrix.`
            : 'Select a themed asset basket below or search for equities, ETFs, crypto, and FRED macro series to inspect rolling correlations, lead-lag cross-correlation, and cointegration.'}
        </p>
        <p className="onboarding-hint">
          Tip: press <kbd className="mono">/</kbd> anywhere to jump straight to asset search.
        </p>
      </div>

      <div className="preset-grid" role="list" aria-label="Themed asset presets">
        {THEMED_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            role="listitem"
            className="preset-card"
            onClick={() => replaceTickers(preset.assets)}
          >
            <span className="preset-card-title">{preset.label}</span>
            <span className="preset-card-desc">{preset.description}</span>
            <div className="preset-card-tickers">
              {preset.assets.map((asset) => (
                <span key={asset.ticker} className="preset-pill">
                  {asset.ticker}
                </span>
              ))}
            </div>
          </button>
        ))}
      </div>
    </section>
  )
}
