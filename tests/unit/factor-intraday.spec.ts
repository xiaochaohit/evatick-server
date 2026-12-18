import { createRequire } from 'node:module'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { stockIntraday, stockMinuteBars } from '../../packages/transport-http/src/factor-intraday.js'

const { DuckDBInstance } = createRequire(new URL(
  '../../packages/transport-http/package.json', import.meta.url,
))('@duckdb/node-api')

const stock = 'cn:equity:XSHE:000001'
const other = 'cn:equity:XSHG:600000'
const range = { start: '2024-01-02', end: '2024-01-05' }

describe('stored intraday equity data', () => {
  type Connection = Parameters<typeof stockIntraday>[0]
  let instance: { connect(): Promise<Connection>; closeSync(): void }
  let db: Connection

  beforeAll(async () => {
    instance = await DuckDBInstance.create(':memory:')
    db = await instance.connect()
    await db.run(`
      CREATE TABLE minute_bars (
        instrument_id VARCHAR, instrument_type VARCHAR, trading_date DATE,
        period_start VARCHAR, period_end VARCHAR, open DOUBLE, high DOUBLE, low DOUBLE,
        close DOUBLE, volume DOUBLE, turnover DOUBLE, adjustment VARCHAR, complete BOOLEAN,
        provider VARCHAR, upstream VARCHAR
      );
      INSERT INTO minute_bars
      SELECT id, 'equity', day::DATE, day || 'T' || t0 || ':00+08:00', day || 'T' || t1 || ':00+08:00',
        10, 12, 9, 11, quantity, amount, adjustment, complete, 'akshare', upstream
      FROM (VALUES
        ('${stock}', '2024-01-08', '09:30', '09:31', 1, 1100, 'none', true, 'eastmoney'),
        ('${stock}', '2024-01-05', '14:59', '15:00', 0, 0, 'none', true, NULL),
        ('${other}', '2024-01-02', '09:28', '09:29', 2, 2200, 'none', true, 'eastmoney'),
        ('${stock}', '2024-01-02', '09:33', '09:34', NULL, NULL, 'none', false, 'sina'),
        ('${stock}', '2024-01-02', '09:31', '09:32', 250, 2750, 'none', true, 'sina'),
        ('${stock}', '2024-01-02', '09:30', '09:31', 3, 3300, 'none', true, 'eastmoney'),
        ('${stock}', '2024-01-02', '09:30', '09:31', 3, 3300, 'forward', true, 'ignored')
      ) t(id, day, t0, t1, quantity, amount, adjustment, complete, upstream);

      CREATE TABLE equity_adjustment_factors (
        instrument_id VARCHAR, effective_date DATE, cumulative_factor DECIMAL(30,15),
        provider VARCHAR, upstream VARCHAR
      );
      INSERT INTO equity_adjustment_factors VALUES
        ('${stock}', '2024-01-05', 1.25, 'broker', NULL),
        ('${stock}', '2024-01-02', 1.04, 'akshare', 'sina'),
        ('${stock}', '2023-12-29', 1, 'akshare', 'sina'),
        ('${other}', '2024-01-03', 4, 'broker', NULL);
      CREATE TABLE equity_adjustment_factor_coverage (instrument_id VARCHAR, as_of_date DATE);
      INSERT INTO equity_adjustment_factor_coverage VALUES ('${stock}', '2024-01-10')
    `)
  })
  afterAll(() => { db.closeSync(); instance.closeSync() })

  it('counts stored and completed bars separately and orders events by effective date', async () => {
    expect(await stockIntraday(db, stock, range)).toEqual({
      minutes: [
        {
          trading_date: '2024-01-02', records: 3, complete_records: 2,
          first_time: '2024-01-02T09:30:00+08:00', last_time: '2024-01-02T09:34:00+08:00',
          sources: 'akshare/eastmoney, akshare/sina',
        },
        {
          trading_date: '2024-01-05', records: 1, complete_records: 1,
          first_time: '2024-01-05T14:59:00+08:00', last_time: '2024-01-05T15:00:00+08:00',
          sources: 'akshare',
        },
      ],
      events: [
        { effective_date: '2024-01-02', cumulative_factor: 1.04, provider: 'akshare', upstream: 'sina' },
        { effective_date: '2024-01-05', cumulative_factor: 1.25, provider: 'broker', upstream: null },
      ],
      factor_through: '2024-01-10',
    })
  })

  it('keeps event history, minute coverage and the verified cutoff independent', async () => {
    const onlyJan3 = { start: '2024-01-03', end: '2024-01-03' }
    expect(await stockIntraday(db, stock, onlyJan3)).toEqual({
      minutes: [], events: [], factor_through: '2024-01-10',
    })
    expect(await stockIntraday(db, other, onlyJan3)).toEqual({
      minutes: [], factor_through: null,
      events: [{ effective_date: '2024-01-03', cumulative_factor: 4, provider: 'broker', upstream: null }],
    })
    expect(await stockIntraday(db, 'cn:equity:XBSE:920047', range)).toEqual({
      minutes: [], events: [], factor_through: null,
    })
  })

  it('returns only the requested raw bars, preserving gaps, original amounts, zeros and nulls', async () => {
    const rows = await stockMinuteBars(db, stock, '2024-01-02')
    expect(rows).toHaveLength(3)
    expect(rows[0]).toEqual({
      period_start: '2024-01-02T09:30:00+08:00', period_end: '2024-01-02T09:31:00+08:00',
      open: 10, high: 12, low: 9, close: 11, volume: 3, amount: 3300,
      complete: true, provider: 'akshare', upstream: 'eastmoney',
    })
    expect(rows[1]).toMatchObject({ period_start: '2024-01-02T09:31:00+08:00', volume: 250 })
    expect(rows[2]).toMatchObject({
      period_start: '2024-01-02T09:33:00+08:00', volume: null, amount: null, complete: false,
    })
    expect(await stockMinuteBars(db, stock, '2024-01-03')).toEqual([])
    expect(await stockMinuteBars(db, stock, '2024-01-05')).toMatchObject([
      { volume: 0, amount: 0, upstream: null },
    ])
  })
})
