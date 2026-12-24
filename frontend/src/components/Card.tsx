import React from 'react'

export type CardStatus = 'ready' | 'loading' | 'empty' | 'error'

export interface CardProps {
  title: string
  subtitle?: React.ReactNode
  actions?: React.ReactNode
  status?: CardStatus
  loadingMessage?: string
  emptyMessage?: string
  errorMessage?: string
  onRetry?: () => void
  /** The content is the previous result while a new one loads. */
  updating?: boolean
  /** Prices are still being loaded, so an empty result is not final. */
  awaitingData?: boolean
  id?: string
  className?: string
  children?: React.ReactNode
}

export default function Card({
  title,
  subtitle,
  actions,
  status: requestedStatus = 'ready',
  loadingMessage: requestedMessage = 'Loading…',
  emptyMessage = 'No data available.',
  errorMessage = 'Something went wrong while loading this section.',
  onRetry,
  updating = false,
  awaitingData = false,
  id,
  className,
  children,
}: CardProps) {
  const isAwaiting = requestedStatus === 'empty' && awaitingData
  const status = isAwaiting ? 'loading' : requestedStatus
  const loadingMessage = isAwaiting ? 'Fetching price history…' : requestedMessage

  return (
    <section
      id={id}
      tabIndex={id ? -1 : undefined}
      className={className ? `card ${className}` : 'card'}
      aria-label={title}
    >
      <header className="card-header">
        <div className="card-heading">
          <h2 className="card-title">{title}</h2>
          {subtitle ? <div className="card-subtitle">{subtitle}</div> : null}
        </div>
        {actions ? <div className="card-actions">{actions}</div> : null}
      </header>

      <div className={updating ? 'card-body is-updating' : 'card-body'} aria-busy={updating}>
        {status === 'loading' && (
          <div className="card-state" role="status" aria-live="polite">
            <span className="spinner spinner--lg" aria-hidden="true" />
            <span>{loadingMessage}</span>
          </div>
        )}

        {status === 'empty' && (
          <div className="card-state">
            <span>{emptyMessage}</span>
          </div>
        )}

        {status === 'error' && (
          <div className="card-state card-state--error" role="alert">
            <span className="card-state-badge">
              <span className="status-dot status-dot--critical" aria-hidden="true" />
              Error
            </span>
            <span>{errorMessage}</span>
            {onRetry ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={onRetry}>
                Retry
              </button>
            ) : null}
          </div>
        )}

        {status === 'ready' ? children : null}
      </div>
    </section>
  )
}
