import { createRequire } from 'node:module'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import {
  ensureFactorTables,
  FactorImportError,
  factorFields,
  importFactors,
} from '../../packages/transport-http/src/factor-import.js'

const { DuckDBInstance } = createRequire(new URL(
  '../../packages/transport-http/package.json', import.meta.url,
))('@duckdb/node-api')

const header = 'instrument_id,trading_date,field,value,available_date,source'
const id = 'cn:equity:XSHE:000001'
const first = id + ',2024-02-29,pe_ttm,12.5,2024-02-29,初次披露'
const revision = id + ',2024-02-29,pe_ttm,-0.5,2024-03-02,更正公告'

describe('local factor import', () => {
  type Connection = Parameters<typeof ensureFactorTables>[0]
  let instance: { connect(): Promise<Connection>; closeSync(): void }
  let db: Connection

  beforeAll(async () => {
    instance = await DuckDBInstance.create(':memory:')
    db = await instance.connect()
    // A halted or delisted equity can have observations without a daily bar.
    await db.run(`
      CREATE TABLE instruments (instrument_id VARCHAR PRIMARY KEY, instrument_type VARCHAR);
      INSERT INTO instruments VALUES
        ('cn:equity:XSHE:000001', 'equity'),
        ('cn:equity:XSHG:600005', 'equity'),
        ('cn:equity:XBSE:920047', 'equity'),
        ('cn:equity:XSHG:600006', 'index')
    `)
    await ensureFactorTables(db)
  })
  beforeEach(async () => { await db.run('DELETE FROM factor_observations') })
  afterAll(() => { db.closeSync(); instance.closeSync() })

  const read = async () => (await db.runAndReadAll(`
    SELECT instrument_id, trading_date::VARCHAR AS trading_date, field, value,
      available_date::VARCHAR AS available_date, source, imported_at IS NOT NULL AS imported
    FROM factor_observations ORDER BY available_date, instrument_id
  `)).getRowObjectsJson()

  it('previews and imports the same batch, including BOM, CRLF, quotes and all venues', async () => {
    const csv = '\uFEFF' + [
      header,
      first,
      'cn:equity:XSHG:600005,2017-02-01,suspended,1,2017-02-01,"公告, ""停牌"""',
      'cn:equity:XBSE:920047,2025-10-09,turnover_rate,1.25e-2,2025-10-09,交易所',
      '',
    ].join('\r\n')
    const summary = {
      count: 3, fields: ['pe_ttm', 'suspended', 'turnover_rate'],
      first_date: '2017-02-01', last_date: '2025-10-09',
    }
    expect(await importFactors(db, csv, false)).toEqual(summary)
    expect(await read()).toEqual([])
    expect(await importFactors(db, csv, true)).toEqual(summary)
    expect(await read()).toMatchObject([
      { trading_date: '2017-02-01', field: 'suspended', value: 1, source: '公告, "停牌"', imported: true },
      { instrument_id: id, value: 12.5, source: '初次披露' },
      { value: 0.0125 },
    ])
  })

  it('keeps corrections alongside earlier versions and never replaces the same version', async () => {
    const csv = [header, revision, first].join('\n')
    expect(await importFactors(db, csv, true)).toEqual({
      count: 2, fields: ['pe_ttm'], first_date: '2024-02-29', last_date: '2024-02-29',
    })
    await ensureFactorTables(db)
    const existing = await read()
    expect(existing).toMatchObject([
      { value: 12.5, available_date: '2024-02-29' },
      { value: -0.5, available_date: '2024-03-02' },
    ])
    for (const commit of [false, true]) {
      const duplicate = [header, first.replace('pe_ttm', 'pb'), revision.replace('-0.5', '2')].join('\n')
      await expect(importFactors(db, duplicate, commit)).rejects.toThrow(FactorImportError)
    }
    expect(await read()).toEqual(existing)
  })

  it('rejects invalid CSV, values, duplicate keys and unknown securities without partial writes', async () => {
    const invalidRows = [
      first.replace('12.5', '42'),
      first.replace(id, 'cn:equity:XSHG:600006'),
      first.replace(id, 'cn:equity:XSHE:000002'),
      first.replace(id, 'cn:index:SSE:000001'),
      revision.replace('2024-02-29', '2023-02-29'),
      revision.replace('2024-03-02', '2024-03-32'),
      revision.replace('2024-03-02', '2024-02-28'),
      revision.replace('更正公告', '  '),
      revision.replace('更正公告', '"未闭合'),
      revision.replace('更正公告', '多,一列'),
      revision.replace('pe_ttm', '__proto__'),
      revision.replace('pe_ttm', 'unknown'),
      ...['', 'Infinity', 'NaN', '0xAB', '1e400', '10%', '5元'].map(v => revision.replace('-0.5', v)),
      ...['is_st,2', 'suspended,-1', 'float_shares,1.2', 'total_mv,-2', 'turnover_rate,-0.2',
        'limit_down,0', 'pre_close,-1'].map(pair => revision.replace('pe_ttm,-0.5', pair)),
    ]
    for (const invalid of ['', header, first, ...invalidRows.map(row => [header, first, row].join('\n'))]) {
      await expect(importFactors(db, invalid, true)).rejects.toThrow(FactorImportError)
    }
    expect(await read()).toEqual([])
  })

  it('keeps provenance literal and accepts every supported field', async () => {
    const source = "经核对'); DROP TABLE instruments; --"
    const rows = Object.keys(factorFields).map(field => first.replace('pe_ttm,12.5', field + ',1')
      .replace('初次披露', '"' + source + '"'))
    const summary = await importFactors(db, [header, ...rows].join('\n'), true)
    expect(summary.count).toBeGreaterThanOrEqual(16)
    expect((await read()).every(row => row.source === source)).toBe(true)
  })

  it('rejects concurrent duplicates without inserting unique rows from the losing batch', async () => {
    const concurrent = await instance.connect()
    try {
      const results = await Promise.allSettled([
        importFactors(db, [header, first, revision].join('\n'), true),
        importFactors(concurrent, [header, first, revision.replace('pe_ttm', 'pb')].join('\n'), true),
      ])
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
      expect(results.find(result => result.status === 'rejected')?.reason).toBeInstanceOf(FactorImportError)
      expect(await read()).toHaveLength(2)
    } finally {
      concurrent.closeSync()
    }
  })

  it('allows 5000 data rows and refuses 5001', async () => {
    const rows = Array.from({ length: 5001 }, (_, i) => {
      const date = new Date(Date.UTC(2010, 0, 1 + i)).toISOString().slice(0, 10)
      return first.replaceAll('2024-02-29', date)
    })
    await expect(importFactors(db, [header, ...rows].join('\n'), true)).rejects.toThrow(/5000/)
    expect(await read()).toEqual([])
    const summary = await importFactors(db, [header, ...rows.slice(1)].join('\n'), true)
    expect(summary.count).toBe(5000)
    expect(await read()).toHaveLength(5000)
  })
})
