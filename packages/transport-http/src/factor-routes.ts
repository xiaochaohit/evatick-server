import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { DataSyncManager } from './data-sync-manager.js'
import { factorCoverage, factorSeries, type FactorRange } from './factor-data.js'
import { factorFields, FactorImportError, importFactors } from './factor-import.js'
import { stockIntraday, stockMinuteBars } from './factor-intraday.js'
import { factorDashboardHtml } from './factor-dashboard.js'
import { BoundedExecutor } from './concurrency.js'

type Query = Record<string, string>

function invalid(reply: FastifyReply, detail: string) {
  return reply.code(400).type('application/problem+json').send({
    type: 'urn:eva:problem:invalid-factor-data', title: 'Invalid factor data',
    status: 400, code: 'INVALID_FACTOR_DATA', detail, retryable: false, request_id: `req_${randomUUID()}`,
  })
}

export function parseRange(query: Query): FactorRange | null {
  if (Object.values(query).some(v => typeof v !== 'string')) return null
  const as_of = query.as_of ?? ''
  const start = query.start ?? '1990-01-01'
  const end = query.end ?? (as_of || new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' }))
  for (const d of [start, end, ...(as_of ? [as_of] : [])]) {
    if (!/^[1-9]\d{3}-\d\d-\d\d$/.test(d) || !Number.isFinite(Date.parse(d)) ||
      new Date(d).toISOString().slice(0, 10) !== d) return null
  }
  if (start > end || (as_of && end > as_of)) return null
  return { start, end, as_of }
}

const rangeError = '请检查日期，起始日不能晚于结束日，版本截止日不能早于结束日。'

export function registerFactorData(app: FastifyInstance, manager: DataSyncManager) {
  const reading = new BoundedExecutor(2)
  const importing = new BoundedExecutor(1)

  app.get('/admin/factors', async (_, reply) => reply
    .header('cache-control', 'no-store')
    .type('text/html; charset=utf-8').send(factorDashboardHtml))

  app.get<{ Querystring: Query }>('/v1/factor-data/coverage', async ({ query }, reply) => {
    reply.header('cache-control', 'no-store')
    const range = parseRange(query)
    if (!range) return invalid(reply, rangeError)
    const { q = '', venue = '', missing = '', issues = '0' } = query
    const limit = Number(query.limit ?? 30)
    const offset = Number(query.offset ?? 0)
    if (q.length > 100 || !['', 'XSHE', 'XSHG', 'XBSE'].includes(venue) ||
        (!['','daily','minutes','adjusted','vwap'].includes(missing) && !Object.hasOwn(factorFields, missing)) ||
        !['0','1'].includes(issues) || !Number.isInteger(limit) || limit < 1 || limit > 100 ||
        !Number.isSafeInteger(offset) || offset < 0) return invalid(reply, '筛选条件或分页无效。')
    const data = await reading.run(() => manager.withFactorConnection(db => factorCoverage(db,
      { ...range, q: q.trim(), venue, missing, issues: issues === '1', limit, offset })))
    return { schema: 'eva.factor-coverage.v1', data, range }
  })

  app.get<{ Querystring: Query }>('/v1/factor-data/series', async ({ query }, reply) => {
    reply.header('cache-control', 'no-store')
    const range = parseRange(query)
    if (!range) return invalid(reply, rangeError)
    const id = query.instrument_id
    if (!/^cn:equity:(XSHG|XSHE|XBSE):\d{6}$/.test(id)) return invalid(reply, '请指定沪深京股票标的 ID。')
    const data = await reading.run(() => manager.withFactorConnection(async db => {
      await db.run('BEGIN TRANSACTION')
      try {
        const series = await factorSeries(db, id, range)
        const detail = await stockIntraday(db, id, range)
        await db.run('COMMIT')
        return { ...series, ...detail }
      } catch (error) {
        await db.run('ROLLBACK')
        throw error
      }
    }))
    return { schema: 'eva.factor-series.v1', data, range, fields: factorFields }
  })

  app.get<{ Querystring: Query }>('/v1/factor-data/minutes', async ({ query }, reply) => {
    reply.header('cache-control', 'no-store')
    const { instrument_id: id, date } = query
    if (typeof id !== 'string' || !/^cn:equity:(XSHG|XSHE|XBSE):\d{6}$/.test(id) ||
        !date || !parseRange({ start: date, end: date })) {
      return invalid(reply, '请指定股票标的 ID 和交易日。')
    }
    const items = await reading.run(() => manager.withFactorConnection(db => stockMinuteBars(db, id, date)))
    return { schema: 'eva.factor-minutes.v1', data: { items } }
  })

  app.get<{ Querystring: Query }>('/v1/factor-data/versions', async ({ query }, reply) => {
    reply.header('cache-control', 'no-store')
    const { field = '', q = '' } = query
    const offset = Number(query.offset ?? 0)
    if (Object.values(query).some(value => typeof value !== 'string') ||
        (field && !Object.hasOwn(factorFields, field)) || q.length > 100 ||
        !Number.isSafeInteger(offset) || offset < 0) return invalid(reply, '字段或分页无效。')
    const data = await reading.run(() => manager.withFactorConnection(async db => {
      const result = await db.runAndReadAll(`
        SELECT f.instrument_id, i.name, f.field, f.value, f.source,
          f.trading_date::VARCHAR AS trading_date, f.available_date::VARCHAR AS available_date,
          f.imported_at::VARCHAR AS imported_at
        FROM factor_observations f JOIN instruments i USING (instrument_id)
        WHERE ($field = '' OR f.field = $field)
          AND contains(lower(f.instrument_id || ' ' || i.name), lower($q))
        ORDER BY f.imported_at DESC, f.trading_date DESC, f.instrument_id, f.field, f.available_date DESC
        LIMIT 31 OFFSET $offset
      `, { field, q: q.trim(), offset })
      const rows = result.getRowObjectsJson()
      return { items: rows.slice(0, 30), has_more: rows.length > 30 }
    }))
    return { schema: 'eva.factor-versions.v1', data }
  })

  app.post<{ Body: { csv?: string; commit?: boolean } }>('/v1/factor-data/import',
    { bodyLimit: 2 * 1024 * 1024 }, async ({ body }, reply) => {
      reply.header('cache-control', 'no-store')
      if (typeof body?.csv !== 'string' || typeof body.commit !== 'boolean') {
        return invalid(reply, '请提供 CSV 文本和布尔类型的 commit。')
      }
      const { csv, commit } = body
      try {
        const data = await importing.run(() => manager.withFactorConnection(db => importFactors(db, csv, commit)))
        return { schema: 'eva.factor-import.v1', data, committed: commit }
      } catch (error) {
        if (error instanceof FactorImportError) return invalid(reply, error.message)
        throw error
      }
    })
}
