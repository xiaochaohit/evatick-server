import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { beforeAll, afterAll, describe, expect, it } from 'vitest'
import { createEvaTickServer } from '@evatick/server'
const { DuckDBInstance } = createRequire(new URL('../../packages/transport-http/package.json', import.meta.url))('@duckdb/node-api')

describe('local preview aggregation', () => {
  let directory: string
  let server: Awaited<ReturnType<typeof createEvaTickServer>>
  const id = 'cn:index:SSE:000001'
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'eva-preview-'))
    const historyPath = join(directory, 'history.duckdb')
    const initial = await createEvaTickServer({ historyPath, healthCheckIntervalMs: 0 })
    await initial.close()
    const db = await DuckDBInstance.create(historyPath)
    const c = await db.connect()
    await c.run(`INSERT INTO instruments VALUES ('${id}', 'index', '000001', '上证指数', 'SSE', NULL, 'active', current_timestamp)`)
    for (const date of ['2026-09-04', '2026-09-07']) {
      // One missing minute must not shift later bucket boundaries.
      const rows = Array.from({ length: 240 }, (_, i) => i).filter(i => !(date.endsWith('07') && i === 2)).map(i => {
        const start = new Date(`${date}T01:30:00Z`).getTime() + (i + (i >= 120 ? 90 : 0)) * 60_000
        const stamp = (time: number) => new Date(time + 8 * 3600_000).toISOString().slice(0, 19) + '+08:00'
        return `('${id}', 'index', '${date}', '${stamp(start)}', '${stamp(start + 60_000)}', ${i}, ${i + 2}, ${i - 1}, ${i + 1}, 10, ${i === 3 ? 'NULL' : 100}, 'none', 'fixture', '${i % 2 ? 'b' : 'a'}', current_timestamp, true)`
      })
      await c.run('INSERT INTO minute_bars (instrument_id,instrument_type,trading_date,period_start,period_end,open,high,low,close,volume,turnover,adjustment,provider,upstream,fetched_at,complete) VALUES ' + rows.join(','))
    }
    for (const [i, date] of ['2025-12-31', '2026-01-02', '2026-01-05', '2026-02-02'].entries()) {
      await c.run(`INSERT INTO daily_bars VALUES ('${id}', 'index', '${date}', ${i + 10}, ${i + 12}, ${i + 9}, ${i + 11}, 100, 1000, 'none', 'fixture', 'daily', current_timestamp)`)
    }
    c.closeSync(); db.closeSync()
    server = await createEvaTickServer({ historyPath, healthCheckIntervalMs: 0 })
  })
  afterAll(async () => { await server?.close(); if (directory) await rm(directory, { recursive: true, force: true }) })
  const bars = async (query: string) => {
    const response = await fetch(`${server.url}/v1/local-data/instruments/${encodeURIComponent(id)}/bars?${query}`)
    expect(response.status).toBe(200)
    return response.json()
  }
  it('aggregates before pagination, preserves gaps and reports actual sources', async () => {
    const page = await bars('interval=5m&limit=1&offset=47')
    expect(page.page.total).toBe(96)
    expect(page.data[0]).toMatchObject({ period_start: '2026-09-07T09:30:00+08:00', period_end: '2026-09-07T09:35:00+08:00', open: '0', high: '6', low: '-1', close: '5', volume: 40, turnover: null, source_records: 4, complete: false, sources: ['fixture · a', 'fixture · b'] })
    const next = await bars('interval=5m&limit=1&offset=48')
    expect(next.data[0].period_end).toBe('2026-09-04T15:00:00+08:00')
  })
  it('excludes lunch from A-share hour buckets without merging trading days', async () => {
    const result = await bars('interval=4h')
    expect(result.page.total).toBe(2)
    expect(result.data.map((b: { source_records: number }) => b.source_records)).toEqual([239, 240])
    expect(result.data[1]).toMatchObject({ open: '0', high: '241', low: '-1', close: '240', volume: 2400, complete: true })
    const hourly = await bars('interval=1h&start=2026-09-04&end=2026-09-04')
    expect(hourly.page.total).toBe(4)
    expect(hourly.data.map((b: { period_start: string }) => b.period_start.slice(11, 16))).toEqual(['14:00', '13:00', '10:30', '09:30'])
  })
  it('uses calendar months, Monday weeks and years, distinct from minutes', async () => {
    const monthly = await bars('interval=1M')
    expect(monthly.page.total).toBe(3)
    expect(monthly.data[1]).toMatchObject({ trading_date: '2026-01-02', open: '11', close: '13', volume: 200, sources: ['fixture · daily'] })
    const weekly = await bars('interval=1w')
    expect(weekly.page.total).toBe(3)
    expect(weekly.data[2]).toMatchObject({ trading_date: '2025-12-31', source_records: 2 })
    expect((await bars('interval=1y')).page.total).toBe(2)
    expect((await bars('interval=1m')).page.total).toBe(479)
  })
  it('accepts all presets and custom units, rejects unsafe or invalid intervals', async () => {
    for (const interval of ['15m', '30m', '1d', '2h', '3d', '2w', '3M', '2y']) await bars(`interval=${interval}`)
    for (const interval of ['0m', '-1m', '1min', '1.5h', '10000m', "1m';DROP TABLE minute_bars"]) {
      const response = await fetch(`${server.url}/v1/local-data/instruments/${id}/bars?interval=${encodeURIComponent(interval)}`)
      expect(response.status).toBe(400)
    }
  })
})
