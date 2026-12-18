import type { DuckDBConnection } from '@duckdb/node-api'

export async function stockIntraday(
  db: DuckDBConnection,
  instrumentId: string,
  range: { start: string; end: string },
) {
  const params = { instrument_id: instrumentId, start: range.start, end: range.end }
  const minutes = await db.runAndReadAll(`
    WITH selected AS (
      SELECT trading_date, period_start, period_end, complete,
        provider || coalesce('/' || upstream, '') AS source
      FROM minute_bars
      WHERE instrument_id = $instrument_id AND instrument_type = 'equity' AND adjustment = 'none'
        AND trading_date BETWEEN $start::DATE AND $end::DATE
    )
    SELECT trading_date::VARCHAR AS trading_date, count(*)::INTEGER AS records,
      count(*) FILTER (WHERE complete)::INTEGER AS complete_records,
      min(period_start) AS first_time, max(period_end) AS last_time,
      string_agg(DISTINCT source, ', ' ORDER BY source) AS sources
    FROM selected GROUP BY trading_date ORDER BY trading_date
  `, params)
  const events = await db.runAndReadAll(`
    SELECT effective_date::VARCHAR AS effective_date, cumulative_factor::DOUBLE AS cumulative_factor,
      provider, upstream
    FROM equity_adjustment_factors
    WHERE instrument_id = $instrument_id AND effective_date BETWEEN $start::DATE AND $end::DATE
    ORDER BY effective_date
  `, params)
  // A covered range can legitimately have no corporate actions.
  const coverage = await db.runAndReadAll(`
    SELECT as_of_date::VARCHAR AS factor_through
    FROM equity_adjustment_factor_coverage WHERE instrument_id = $instrument_id
  `, { instrument_id: instrumentId })
  const through = coverage.getRowObjectsJson()[0]?.factor_through
  return {
    minutes: minutes.getRowObjectsJson().map(row => ({
      trading_date: String(row.trading_date),
      records: Number(row.records),
      complete_records: Number(row.complete_records),
      first_time: String(row.first_time),
      last_time: String(row.last_time),
      sources: String(row.sources),
    })),
    events: events.getRowObjectsJson().map(row => ({
      effective_date: String(row.effective_date),
      cumulative_factor: Number(row.cumulative_factor),
      provider: String(row.provider),
      upstream: row.upstream === null ? null : String(row.upstream),
    })),
    factor_through: typeof through === 'string' ? through : null,
  }
}

export async function stockMinuteBars(db: DuckDBConnection, instrumentId: string, date: string) {
  // Show only stored minutes; volume and amount stay in the upstream provider's original units.
  const result = await db.runAndReadAll(`
    SELECT period_start, period_end, open, high, low, close, volume, turnover AS amount,
      complete, provider, upstream
    FROM minute_bars
    WHERE instrument_id = $instrument_id AND instrument_type = 'equity' AND adjustment = 'none'
      AND trading_date = $date::DATE
    ORDER BY period_start
  `, { instrument_id: instrumentId, date })
  return result.getRowObjectsJson().map(row => ({
    period_start: String(row.period_start),
    period_end: String(row.period_end),
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
    volume: row.volume === null ? null : Number(row.volume),
    amount: row.amount === null ? null : Number(row.amount),
    complete: Boolean(row.complete),
    provider: String(row.provider),
    upstream: row.upstream === null ? null : String(row.upstream),
  }))
}
