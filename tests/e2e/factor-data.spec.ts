import { request } from 'node:http'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import type { CatalogInstrument, ProviderBar } from '@evatick/core'
import { createEvaTickServer } from '@evatick/server'
import { DataSyncManager } from '../../packages/transport-http/src/data-sync-manager.js'

const stock: CatalogInstrument = {
  instrumentId: 'cn:equity:XSHE:000001', type: 'equity', market: 'CN', symbol: '000001',
  name: '平安银行', venue: 'XSHE', currency: 'CNY', status: 'active',
  aliases: [], capabilities: ['bars'], identifiers: [],
}
const range = 'start=2024-01-02&end=2024-01-05'
const series = `/series?instrument_id=${stock.instrumentId}&${range}`
const coverage = `/coverage?${range}`
const header = 'instrument_id,trading_date,field,value,available_date,source'

function bar(date: string, amount: string | null): ProviderBar {
  return {
    source: 'sina', interval: '1d', tradingDate: date,
    periodStart: `${date}T00:00:00+08:00`, periodEnd: `${date}T23:59:59+08:00`,
    currency: 'CNY', open: '10', high: '12', low: '9', close: '11',
    volume: 200, turnover: amount, adjustment: 'none', complete: true,
  }
}

async function withHistory(test: (url: string, socket: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'eva-factor-data-'))
  const historyPath = join(directory, 'history.duckdb')
  const upstream = vi.fn(async (): Promise<never> => {
    throw new Error('The factor console must only read stored data')
  })
  try {
    const manager = new DataSyncManager({
      databasePath: historyPath, loadInstruments: upstream, refreshInstruments: upstream,
      loadBars: upstream, loadAdjustmentFactors: upstream,
    })
    try {
      const source = { provider: 'akshare', upstream: 'sina' }
      await manager.storeBars(stock, {
        ...source,
        bars: [
          bar('2024-01-05', null), bar('2024-01-04', null), bar('2024-01-03', '2100'),
          bar('2024-01-02', '2000'), bar('2023-12-28', '2000'),
        ],
      }, { adjustment: 'none' })
      await manager.storeAdjustmentFactors(stock, {
        ...source, asOfDate: '2024-01-04',
        factors: [
          { effectiveDate: '2023-12-01', cumulativeFactor: '1.25' },
          { effectiveDate: '2024-01-03', cumulativeFactor: '2' },
        ],
      })
      for (const instrument of [
        { ...stock, instrumentId: 'cn:equity:XSHG:600000', venue: 'XSHG', symbol: '600000', name: '浦发银行' },
        { ...stock, instrumentId: 'cn:index:SSE:000001', type: 'index' as const, venue: 'XSHG', name: '上证指数' },
      ]) {
        await manager.storeBars(instrument, {
          ...source, bars: [bar('2024-01-03', '2000')],
        }, { adjustment: 'none' })
      }
      const benchmark = {
        ...stock, type: 'index' as const, instrumentId: 'cn:index:CSI:000300', symbol: '000300', name: '沪深300',
      }
      await manager.storeBars(benchmark, {
        ...source, bars: [bar('2023-12-29', '2000'), bar('2024-01-03', '2000')],
      }, { adjustment: 'none' })
      await manager.storeBars(stock, {
        ...source, bars: [{
          ...bar('2024-01-02','2000'), interval: '1m', periodStart: '2024-01-02T09:30:00+08:00',
          periodEnd: '2024-01-02T09:31:00+08:00',
        }],
      }, { interval: '1m', adjustment: 'none' })
    } finally {
      await manager.close()
    }

    const socket = join(directory, 'prices.sock')
    const server = await createEvaTickServer({ historyPath, healthCheckIntervalMs: 0, factorSocketPath: socket })
    try {
      await server.mountProvider({
        id: 'akshare', listInstruments: upstream, getBars: upstream, getAdjustmentFactors: upstream,
      })
      await test(server.url, socket)
      expect(upstream).not.toHaveBeenCalled()
    } finally {
      await server.close()
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

async function read(url: string, path: string) {
  const response = await fetch(`${url}/v1/factor-data${path}`)
  expect(response.status).toBe(200)
  return (await response.json()).data
}

function upload(url: string, csv: string, commit: boolean) {
  return fetch(`${url}/v1/factor-data/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ csv, commit }),
  })
}

describe('factor data management', () => {
  it('makes local daily history available only on a separate read-only socket', async () => {
    await withHistory(async (url, socketPath) => {
      const get = (path: string, method = 'GET') => new Promise<{ status: number; body: string }>((resolve, reject) => {
        request({ socketPath, path, method }, res => {
          let body = ''
          res.on('data', chunk => { body += chunk })
          res.on('end', () => resolve({ status: res.statusCode!, body }))
        }).on('error', reject).end()
      })
      expect((await stat(socketPath)).mode & 0o777).toBe(0o660)
      const result = await get(series)
      expect(result.status).toBe(200)
      const { data } = JSON.parse(result.body)
      expect(data.instrument_id).toBe(stock.instrumentId)
      expect(data.items).toEqual((await read(url, series)).items)
      expect((await fetch(url + series)).status).toBe(404)
      expect((await get('/v1/factor-data/import', 'POST')).status).toBe(404)
      expect((await get('/admin')).status).toBe(404)
      expect((await get(series + '&as_of=2024-02-01')).status).toBe(400)
      expect((await get('/series')).status).toBe(400)
      expect((await fetch(url + '/v1/factor-data/session')).status).toBe(401)
    })
  })

  it('opens the console and counts only stored equities in the requested range', async () => {
    await withHistory(async (url) => {
      const page = await fetch(`${url}/admin/factors`)
      expect(page.status).toBe(200)
      expect(await page.text()).toContain('因子数据')

      const first = await read(url, coverage + '&limit=1&offset=0')
      const second = await read(url, coverage + '&limit=1&offset=1')
      expect(first.total).toBe(2)
      expect(second.total).toBe(2)
      expect([...first.items, ...second.items].map((item) => item.instrument_id).sort()).toEqual([
        'cn:equity:XSHE:000001', 'cn:equity:XSHG:600000',
      ])
      expect(await read(url, coverage + '&q=000001&venue=XSHE')).toMatchObject({
        total: 1,
        items: [{
          instrument_id: stock.instrumentId, symbol: '000001', records: 4,
          first_date: '2024-01-02', last_date: '2024-01-05',
          adjusted_records: 3, vwap_records: 2,
        }],
      })
      expect(await read(url, coverage + '&q=000001&venue=XSHG')).toMatchObject({ total: 0, items: [] })
    })
  })

  it('finds stocks with no selected data and respects visibility of later revisions', async () => {
    await withHistory(async url => {
      const csv = [header, [stock.instrumentId, '2024-01-03', 'pe_ttm', 10, '2024-01-06', 'fixture'].join(',')].join('\n')
      expect((await upload(url, csv, true)).ok).toBe(true)
      const byMissing = coverage + '&missing='
      expect(await read(url, byMissing + 'daily')).toMatchObject({ total: 0 })
      expect(await read(url, byMissing + 'pe_ttm')).toMatchObject({ total: 2 })
      for (const term of ['minutes', 'adjusted', 'pe_ttm&as_of=2024-01-06']) {
        expect(await read(url, byMissing + term)).toMatchObject({ total: 1, items: [{ symbol: '600000' }] })
      }
      expect((await fetch(url + '/v1/factor-data' + byMissing + 'unknown')).status).toBe(400)
    })
  })

  it('applies the latest effective cumulative factor only through its verified coverage', async () => {
    await withHistory(async (url) => {
      expect(await read(url, series)).toMatchObject({
        total: 4,
        items: [
          {
            trading_date: '2024-01-02', open: 10, close: 11, volume: 200, amount: 2000,
            adjustment_factor: 1.25, adjusted_close: 13.75, adjusted_vwap: 12.5,
            pre_close: null, turnover_rate: null,
          },
          {
            trading_date: '2024-01-03', adjustment_factor: 2, adjusted_close: 22,
            adjusted_vwap: 21, pre_close: null, turnover_rate: null,
          },
          {
            trading_date: '2024-01-04', adjustment_factor: 2, adjusted_close: 22,
            amount: null, adjusted_vwap: null,
          },
          {
            trading_date: '2024-01-05', close: 11, adjustment_factor: null,
            adjusted_close: null, adjusted_vwap: null,
          },
        ],
      })
    })
  })

  it('finds a single missing date even when its neighbours are outside the filter', async () => {
    await withHistory(async url => {
      const date = '2023-12-29'
      const path = '/series?instrument_id=' + stock.instrumentId + '&start=' + date + '&end=' + date
      const list = '/coverage?start=2023-12-28&end=2024-01-03&issues=1&venue=XSHE'
      expect(await read(url, list)).toMatchObject({ total: 1, items: [{ unverified_days: 1 }] })
      expect(await read(url, path)).toMatchObject({
        comparison_days: 1, items: [{ trading_date: date, close: null, suspended: null, issues: ['无日线'] }],
      })
      const result = await upload(url, [header,
        [stock.instrumentId, date, 'suspended', 1, date, 'fixture'].join(','),
      ].join('\n'), true)
      expect(result.status).toBe(200)
      expect(await read(url, path)).toMatchObject({ items: [{ suspended: 1, close: null, issues: [] }] })
      expect(await read(url, list)).toMatchObject({ total: 0 })
      expect(await read(url, '/coverage?start=2023-12-29&end=2023-12-29&issues=1&venue=XSHE'))
        .toMatchObject({ total: 0 })
      expect(await read(url, '/versions?field=suspended&q=000001')).toMatchObject({
        has_more: false, items: [{ instrument_id: stock.instrumentId, field: 'suspended', value: 1 }],
      })
    })
  })

  it('flags a suspension conflicting with a stored bar without double counting a gap', async () => {
    await withHistory(async url => {
      const date = '2024-01-03'
      const csv = [header, [stock.instrumentId, date, 'suspended', 1, date, 'fixture'].join(',')].join('\n')
      expect((await upload(url, csv, true)).ok).toBe(true)
      expect(await read(url, '/coverage?start=2024-01-03&end=2024-01-03&issues=1&venue=XSHE'))
        .toMatchObject({ total: 1, items: [{ records: 1, unverified_days: 0, adjusted_records: 0 }] })
      expect((await read(url, series)).items[1]).toMatchObject({
        trading_date: date, close: 11, adjusted_close: null, issues: ['停牌与日线冲突'],
      })
    })
  })

  it('does not treat a financial reporting date as a missing trading day', async () => {
    await withHistory(async url => {
      const csv = [header, [stock.instrumentId, '2024-03-31', 'roe', 0.08, '2024-04-30', 'fixture'].join(',')].join('\n')
      expect((await upload(url, csv, true)).ok).toBe(true)
      const path = '/series?instrument_id=' + stock.instrumentId + '&start=2024-03-31&end=2024-03-31'
      expect(await read(url, path)).toMatchObject({ items: [] })
      expect(await read(url, path + '&as_of=2024-04-30')).toMatchObject({
        items: [{ benchmark_day: false, trading_date: '2024-03-31', extra: { roe: 0.08 }, issues: [] }],
      })
    })
  })

  it('shows only local 1m bars and event dates for the selected stock', async () => {
    await withHistory(async url => {
      expect(await read(url, series)).toMatchObject({
        comparison_days: 1, minutes: [{ trading_date: '2024-01-02', records: 1, complete_records: 1 }],
        events: [{ effective_date: '2024-01-03', cumulative_factor: 2 }], factor_through: '2024-01-04',
      })
      const minute = '/minutes?instrument_id=' + stock.instrumentId + '&date='
      expect(await read(url, minute + '2024-01-02')).toMatchObject({ items: [{ volume: 200, amount: 2000 }] })
      expect(await read(url, minute + '2024-01-05')).toMatchObject({ items: [] })
      expect((await fetch(url + '/v1/factor-data' + minute + '2024-02-30')).status).toBe(400)
    })
  })

  it('previews without writing and keeps later observations out of historical results', async () => {
    await withHistory(async (url) => {
      const csv = [
        header,
        `${stock.instrumentId},2024-01-02,pe_ttm,9.75,2024-01-08,fixture`,
        `${stock.instrumentId},2024-01-02,pe_ttm,8,2024-01-02,fixture`,
        `${stock.instrumentId},2024-01-02,pre_close,9.95,2024-01-02,fixture`,
        `${stock.instrumentId},2024-01-02,turnover_rate,0.012,2024-01-03,fixture`,
      ].join('\n')
      const preview = await upload(url, csv, false)
      expect(preview.ok).toBe(true)
      expect(await preview.json()).toMatchObject({ data: { count: 4 } })
      expect((await read(url, series)).items[0].pre_close).toBeNull()

      const saved = await upload(url, csv, true)
      expect(saved.ok).toBe(true)
      expect(await saved.json()).toMatchObject({ data: { count: 4 } })
      const daily = await read(url, series)
      expect(daily.items[0]).toMatchObject({ pre_close: 9.95, turnover_rate: null, extra: { pe_ttm: 8 } })
      expect(daily.items[1]).toMatchObject({ pre_close: null, turnover_rate: null })
      const original = await read(url, series + '&as_of=2024-01-05')
      expect(original.items[0]).toMatchObject({ turnover_rate: 0.012, extra: { pe_ttm: 8 } })
      const corrected = await read(url, series + '&as_of=2024-01-08')
      expect(corrected.items[0]).toMatchObject({ close: 11, pre_close: 9.95, extra: { pe_ttm: 9.75 } })
    })
  })

  it('rejects invalid ranges and leaves no partial writes after invalid CSV', async () => {
    await withHistory(async (url) => {
      for (const path of [
        '/coverage?start=2024-02-01&end=2024-01-01',
        series + '&as_of=2024-01-04',
      ]) {
        expect((await fetch(`${url}/v1/factor-data${path}`)).status).toBe(400)
      }
      const invalid = [
        header,
        `${stock.instrumentId},2024-01-02,pre_close,10,2024-01-02,fixture`,
        `${stock.instrumentId},2024-01-02,pe_ttm,invalid,2024-01-02,fixture`,
      ].join('\n')
      expect((await upload(url, invalid, true)).status).toBe(400)
      expect((await read(url, series)).items[0].pre_close).toBeNull()
    })
  })

  it('requires an admin session for the console, both local reads and CSV imports', async () => {
    const server = await createEvaTickServer({ adminPassword: 'test-admin-only', healthCheckIntervalMs: 0 })
    try {
      const page = await fetch(`${server.url}/admin/factors`, { redirect: 'manual' })
      expect(page.status).toBe(302)
      expect(page.headers.get('location')).toContain('/admin/login?next=')
      for (const path of [coverage, series, '/versions', '/minutes', '/session']) {
        expect((await fetch(`${server.url}/v1/factor-data${path}`)).status).toBe(401)
      }
      expect((await upload(server.url, header, true)).status).toBe(401)
      const login = await fetch(server.url + '/admin/session', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'admin', password: 'test-admin-only' }),
      })
      expect(login.status).toBe(200)
      const cookie = login.headers.get('set-cookie')!.split(';')[0]
      expect((await fetch(server.url + '/v1/factor-data/session', { headers: { cookie } })).status).toBe(204)
    } finally {
      await server.close()
    }
  })
})
