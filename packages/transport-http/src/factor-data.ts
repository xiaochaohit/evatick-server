import type { DuckDBConnection } from '@duckdb/node-api'

export interface FactorRange {
  start: string
  end: string
  // Empty means day-by-day visibility. An explicit cutoff is for revision audits.
  as_of: string
}

export interface FactorFilter extends FactorRange {
  q: string
  venue: string
  missing: string
  issues: boolean
  limit: number
  offset: number
}

const priceCheck = `isfinite(b.open) AND isfinite(b.high) AND isfinite(b.low) AND isfinite(b.close)
  AND b.low > 0 AND b.high >= greatest(b.open, b.close) AND b.low <= least(b.open, b.close)`

// The warehouse stores the upstream volume verbatim. Only convert known lot
// sources or a unique match to the daily price range, keeping raw units visible.
const volumeExpression = `CASE
  WHEN NOT isfinite(b.volume) OR b.volume <= 0 THEN NULL
  WHEN b.upstream IN ('sina','baostock') THEN b.volume
  WHEN b.upstream = 'eastmoney' THEN b.volume * 100
  WHEN b.turnover / b.volume BETWEEN b.low - .01 AND b.high + .01
    AND NOT (b.turnover / (100 * b.volume) BETWEEN b.low - .01 AND b.high + .01) THEN b.volume
  WHEN b.turnover / (100 * b.volume) BETWEEN b.low - .01 AND b.high + .01
    AND NOT (b.turnover / b.volume BETWEEN b.low - .01 AND b.high + .01) THEN b.volume * 100
END`

const rawColumns = `b.instrument_id, b.trading_date, b.provider, b.upstream, b.fetched_at,
  b.open, b.high, b.low, b.close, b.volume AS raw_volume, b.turnover AS amount,
  (${priceCheck}) AS valid_prices, ${volumeExpression} AS shares`
const vwapExpression = `CASE WHEN valid_prices AND isfinite(amount) AND amount > 0 AND shares > 0
  AND amount / shares BETWEEN low - .01 AND high + .01 THEN amount / shares END`
const visible = `available_date <= coalesce(try_cast($as_of AS DATE), trading_date)`

export async function factorCoverage(db: DuckDBConnection, filter: FactorFilter) {
  const { q, venue, start, end, as_of, limit, offset, missing } = filter
  const result = await db.runAndReadAll(`
    WITH scope AS (
      SELECT instrument_id, symbol, name, venue FROM instruments
      WHERE instrument_type = 'equity' AND starts_with(instrument_id, 'cn:equity:')
        AND ($venue = '' OR venue = $venue)
        AND contains(lower(symbol || ' ' || name || ' ' || instrument_id),lower($q))
    ), calendar AS (
      SELECT trading_date FROM daily_bars
      WHERE instrument_id = 'cn:index:CSI:000300' AND adjustment = 'none'
        AND trading_date BETWEEN $start::DATE AND $end::DATE
    ), span AS (
      SELECT instrument_id, min(trading_date) AS first_day, max(trading_date) AS last_day
      FROM daily_bars JOIN scope USING (instrument_id)
      WHERE adjustment = 'none' AND instrument_type = 'equity'
      GROUP BY instrument_id
    ), raw AS (
      SELECT ${rawColumns} FROM daily_bars b JOIN scope USING (instrument_id)
      WHERE b.adjustment = 'none' AND b.instrument_type = 'equity'
        AND b.trading_date BETWEEN $start::DATE AND $end::DATE
    ), halts AS (
      SELECT instrument_id, trading_date FROM factor_observations
      WHERE field = 'suspended' AND trading_date BETWEEN $start::DATE AND $end::DATE AND ${visible}
      GROUP BY instrument_id, trading_date HAVING arg_max(value,available_date) = 1
    ), stats AS (
      SELECT r.instrument_id,
        count(calendar.trading_date) FILTER (WHERE h.instrument_id IS NULL)::INTEGER AS matched_trading_days,
        count(*)::INTEGER AS records, min(trading_date)::VARCHAR AS first_date,
        max(trading_date)::VARCHAR AS last_date,
        count(*) FILTER (WHERE h.instrument_id IS NULL AND valid_prices AND trading_date <= c.as_of_date)::INTEGER AS adjusted_records,
        count(${vwapExpression})::INTEGER AS vwap_records,
        count(*) FILTER (WHERE NOT valid_prices)::INTEGER AS invalid_prices,
        count(*) FILTER (WHERE shares IS NULL)::INTEGER AS unchecked_volume,
        count(*) FILTER (WHERE amount IS NULL OR NOT isfinite(amount) OR amount <= 0)::INTEGER AS missing_amount,
        string_agg(DISTINCT r.provider || coalesce('/' || r.upstream,''), ', ') AS sources
      FROM raw r LEFT JOIN calendar USING (trading_date)
      LEFT JOIN halts h USING (instrument_id, trading_date)
      LEFT JOIN equity_adjustment_factor_coverage c USING (instrument_id)
      GROUP BY r.instrument_id
    ), explained AS (
      SELECT h.instrument_id, count(*)::INTEGER AS n
      FROM halts h JOIN calendar USING (trading_date) JOIN span USING (instrument_id)
      WHERE trading_date BETWEEN first_day AND last_day
      GROUP BY h.instrument_id
    ), additions AS (
      SELECT instrument_id, count(DISTINCT field)::INTEGER AS field_count,
        bool_or(field = $missing) AS has_field
      FROM factor_observations WHERE trading_date BETWEEN $start::DATE AND $end::DATE
        AND ${visible} GROUP BY instrument_id
    )
    SELECT s.*, coalesce(d.records,0) AS records, d.first_date, d.last_date,
      (SELECT count(*)::INTEGER FROM calendar WHERE trading_date BETWEEN span.first_day AND span.last_day)
        - coalesce(d.matched_trading_days,0) - coalesce(explained.n,0) AS unverified_days,
      coalesce(explained.n,0) AS suspended_days,
      coalesce(d.adjusted_records,0) AS adjusted_records, coalesce(d.vwap_records,0) AS vwap_records,
      coalesce(d.invalid_prices,0) AS invalid_prices, coalesce(d.unchecked_volume,0) AS unchecked_volume,
      coalesce(d.missing_amount,0) AS missing_amount, d.sources, coalesce(a.field_count,0) AS field_count,
      c.as_of_date::VARCHAR AS factor_through
    FROM scope s LEFT JOIN stats d USING (instrument_id)
    LEFT JOIN span USING (instrument_id)
    LEFT JOIN explained USING (instrument_id)
    LEFT JOIN additions a USING (instrument_id)
    LEFT JOIN equity_adjustment_factor_coverage c USING (instrument_id)
    WHERE CASE $missing
      WHEN '' THEN true
      WHEN 'daily' THEN d.records IS NULL
      WHEN 'adjusted' THEN coalesce(d.adjusted_records,0) = 0
      WHEN 'vwap' THEN coalesce(d.vwap_records,0) = 0
      ELSE NOT coalesce(a.has_field,false) END
    ${missing === 'minutes' ? `AND NOT EXISTS (
      SELECT 1 FROM minute_bars m WHERE m.instrument_id = s.instrument_id AND m.adjustment = 'none'
        AND m.trading_date BETWEEN $start::DATE AND $end::DATE
    )` : ''}
    ORDER BY records DESC, s.symbol, s.instrument_id
  `, { start, end, as_of, q, venue, missing })
  const rows = result.getRowObjectsJson().filter((row) => !filter.issues ||
    (!row.records && !row.suspended_days) || Boolean(row.unverified_days) ||
    row.adjusted_records !== row.records || row.vwap_records !== row.records)
  const totals = { records: 0, adjusted_records: 0, vwap_records: 0, supplemented: 0 }
  for (const row of rows) {
    totals.records += Number(row.records)
    totals.adjusted_records += Number(row.adjusted_records)
    totals.vwap_records += Number(row.vwap_records)
    if (row.field_count) totals.supplemented++
  }
  return { total: rows.length, totals, items: rows.slice(offset, offset + limit) }
}

interface Observation {
  field: string
  value: number
  source: string
  available_date: string
  imported_at: string
}

function finite(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function scaled(v: number | null, factor: number | null) {
  return v === null || factor === null ? null : finite(v * factor)
}

export async function factorSeries(db: DuckDBConnection, instrumentId: string, range: FactorRange) {
  const { start, end, as_of } = range
  const params = { instrument_id: instrumentId, start, end }
  // Per-instrument reads avoid a calendar × universe join. Include earlier
  // events for the ASOF join, even when the requested period starts later.
  const bars = await db.runAndReadAll(`
    WITH raw AS (
      SELECT ${rawColumns} FROM daily_bars b
      WHERE b.instrument_id = $instrument_id AND b.instrument_type = 'equity'
        AND b.adjustment = 'none' AND b.trading_date BETWEEN $start::DATE AND $end::DATE
    ), events AS (
      SELECT effective_date, cumulative_factor, instrument_id FROM equity_adjustment_factors
      WHERE instrument_id = $instrument_id AND effective_date <= $end::DATE
    )
    SELECT r.* EXCLUDE (trading_date, fetched_at), r.trading_date::VARCHAR AS day,
      r.fetched_at::VARCHAR AS fetched_at, ${vwapExpression} AS raw_vwap,
      CASE WHEN c.as_of_date >= r.trading_date THEN coalesce(e.cumulative_factor,1)::DOUBLE END AS factor,
      c.provider AS factor_provider, c.upstream AS factor_upstream
    FROM raw r ASOF LEFT JOIN events e
      ON r.instrument_id = e.instrument_id AND r.trading_date >= e.effective_date
    LEFT JOIN equity_adjustment_factor_coverage c ON c.instrument_id = r.instrument_id
    ORDER BY r.trading_date
  `, params)
  const extras = await db.runAndReadAll(`
    SELECT trading_date::VARCHAR AS day, field, value, source,
      available_date::VARCHAR AS available_date, imported_at::VARCHAR AS imported_at
    FROM factor_observations
    WHERE instrument_id = $instrument_id AND trading_date BETWEEN $start::DATE AND $end::DATE
      AND ${visible}
    QUALIFY row_number() OVER (PARTITION BY trading_date, field ORDER BY available_date DESC) = 1
    ORDER BY trading_date, field
  `, { ...params, as_of })
  const revisions = new Map<string, Observation[]>()
  for (const row of extras.getRowObjectsJson()) {
    const day = String(row.day)
    const list = revisions.get(day) ?? []
    list.push({
      field: String(row.field), value: Number(row.value), source: String(row.source),
      available_date: String(row.available_date), imported_at: String(row.imported_at),
    })
    revisions.set(day, list)
  }
  const byDay = new Map(bars.getRowObjectsJson().map(r => [String(r.day), r]))
  const days = new Set([...byDay.keys(), ...revisions.keys()])
  // Only report possible holes inside the actual span. A missing quote by
  // itself says nothing about a suspension, listing or delisting.
  const benchmark = await db.runAndReadAll(`
    WITH span AS (
      SELECT min(trading_date) AS first_day, max(trading_date) AS last_day FROM daily_bars
      WHERE instrument_id = $instrument_id AND instrument_type = 'equity' AND adjustment = 'none'
    )
    SELECT trading_date::VARCHAR AS day FROM daily_bars, span
    WHERE instrument_id = 'cn:index:CSI:000300' AND adjustment = 'none'
      AND trading_date BETWEEN $start::DATE AND $end::DATE
      AND trading_date BETWEEN first_day AND last_day
  `, params)
  const reference = benchmark.getRowObjectsJson()
  const calendar = new Set(reference.map(row => String(row.day)))
  for (const day of calendar) days.add(day)
  const items = [...days].sort().map(day => {
    const row = byDay.get(day)
    const evidence = revisions.get(day) ?? []
    const extra: Record<string, number> = Object.fromEntries(evidence.map(r => [r.field, r.value]))
    const factor = finite(row?.factor)
    const valid = row?.valid_prices && extra.suspended !== 1
    const multiplier = valid ? factor : null
    const issues: string[] = []
    if (!row && calendar.has(day) && extra.suspended !== 1) issues.push('无日线')
    if (row) {
      if (extra.suspended === 1) issues.push('停牌与日线冲突')
      if (!row.valid_prices) issues.push('价格异常')
      if (factor === null) issues.push('复权未覆盖')
      if (!row.shares) issues.push('量或单位待核')
      if (!row.amount || Number(row.amount) < 0) issues.push('成交额待核')
      if (!row.raw_vwap) issues.push('均价不可用')
    }
    return {
      trading_date: day, benchmark_day: calendar.has(day), has_bar: Boolean(row),
      open: finite(row?.open), high: finite(row?.high), low: finite(row?.low), close: finite(row?.close),
      raw_volume: finite(row?.raw_volume), volume: finite(row?.shares), amount: finite(row?.amount),
      raw_vwap: finite(row?.raw_vwap), adjustment_factor: factor,
      adjusted_open: scaled(finite(row?.open), multiplier),
      adjusted_high: scaled(finite(row?.high), multiplier),
      adjusted_low: scaled(finite(row?.low), multiplier),
      adjusted_close: scaled(finite(row?.close), multiplier),
      adjusted_vwap: scaled(finite(row?.raw_vwap), multiplier),
      pre_close: extra.pre_close ?? null, turnover_rate: extra.turnover_rate ?? null,
      is_st: extra.is_st ?? null, suspended: extra.suspended ?? null,
      provider: row?.provider ?? null, upstream: row?.upstream ?? null, fetched_at: row?.fetched_at ?? null,
      factor_provider: row?.factor_provider ?? null, factor_upstream: row?.factor_upstream ?? null,
      extra, evidence, issues,
    }
  })
  return { total: items.length, items, comparison_days: reference.length }
}
