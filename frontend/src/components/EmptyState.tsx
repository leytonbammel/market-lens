import React from 'react'
import { useWatchlistsStore } from '../hooks/useWatchlists.ts'
import { useMarketStore } from '../store/useMarketStore.ts'
import { THEMED_PRESETS } from '../utils/presets.ts'
import { watchlistToPresetAssets } from '../utils/watchlists.ts'

export interface EmptyStateProps {
  onImportCsv: () => void
}

export default function EmptyState({ onImportCsv }: EmptyStateProps) {
  const selectedTickers = useMarketStore((s) => s.selectedTickers)
  const replaceTickers = useMarketStore((s) => s.replaceTickers)
  const watchlists = useWatchlistsStore((s) => s.watchlists)

  const hasOne = selectedTickers.length === 1

  return (
    <section className="onboarding" aria-label="Get started">
      <div className="onboarding-header">
        <h2 className="onboarding-title">Explore market correlations &amp; lead-lag structure</h2>
        <p className="onboarding-lead">
          {hasOne
            ? `You have selected ${selectedTickers[0]}. Add at least one more asset from search or pick a preset basket below to build a correlation matrix.`
            : 'Select a themed asset basket below or search for equities, ETFs, crypto, and FRED macro series to inspect rolling correlations, lead-lag cross-correlation, and cointegration.'}
        </p>
        <p className="onboarding-hint">
          Tip: press <kbd className="kbd-key">/</kbd> anywhere to jump straight to asset search, or{' '}
          <button type="button" className="link-btn" onClick={onImportCsv}>
            import your own series from a CSV file
          </button>
          .
        </p>
      </div>

      <div className="preset-grid" aria-label="Themed asset presets">
        {THEMED_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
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

      {watchlists.length > 0 ? (
        <div className="onboarding-section">
          <h3 className="onboarding-section-title">Saved watchlists</h3>
          <div className="preset-grid" aria-label="Saved watchlists">
            {watchlists.map((wl) => (
              <button
                key={wl.id}
                type="button"
                className="preset-card"
                onClick={() => replaceTickers(watchlistToPresetAssets(wl), wl.portfolioWeights)}
              >
                <span className="preset-card-title">{wl.name}</span>
                <div className="preset-card-tickers">
                  {wl.tickers.map((ticker) => (
                    <span key={ticker} className="preset-pill">
                      {ticker}
                    </span>
                  ))}
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  )
}
