/** Preview intervals are independent of persisted/synchronization intervals. */
export function parsePreviewInterval(value: string): { base: '1m' | '1d'; size: number; unit: string } | null {
  const match = /^([1-9]\d{0,3})(m|h|d|w|M|y)$/.exec(value)
  if (!match) return null
  const size = Number(match[1])
  const unit = match[2]!
  return { base: unit === 'm' || unit === 'h' ? '1m' : '1d', size, unit }
}

/** All interpolated values below come from the validated parser, never raw SQL input. */
export function previewBucket(value: string, instrumentId: string): string {
  const interval = parsePreviewInterval(value)
  if (!interval) throw new Error('Invalid preview interval')
  const { size, unit, base } = interval
  if (base === '1m') {
    const minutes = size * (unit === 'h' ? 60 : 1)
    if (/^cn:(equity|index):/.test(instrumentId)) {
      // A-share trading minutes: 09:30–11:30 then 13:00–15:00.
      // Clock-based slots preserve gaps; row_number would silently compress missing data.
      return "trading_date::VARCHAR || ':' || floor((date_diff('minute', trading_date + TIME '09:30:00', period_start::TIMESTAMP) - CASE WHEN period_start::TIMESTAMP::TIME >= TIME '13:00:00' THEN 90 ELSE 0 END) / " + minutes + ")::VARCHAR"
    }
    return "floor(epoch(period_start::TIMESTAMPTZ) / " + minutes * 60 + ")::VARCHAR"
  }
  const units: Record<string, string> = { d: 'days', w: 'weeks', M: 'months', y: 'years' }
  return "time_bucket(INTERVAL '" + size + " " + units[unit] + "', trading_date)::VARCHAR"
}
