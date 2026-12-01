import { creditsTitle, usd, useApiCredits } from '@/data/api-credits'

export function ApiCreditsDot() {
  const c = useApiCredits()
  if (!c) return null
  const title = creditsTitle(c)
  return (
    <span className="api-credits-dot" role="status" title={title} aria-label={title}>
      <span className="api-credits-dot-mark" aria-hidden="true" />
      {usd(c.spentUsd)}
    </span>
  )
}
