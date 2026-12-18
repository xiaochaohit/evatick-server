import { chmod, stat } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import Fastify from 'fastify'
import { BoundedExecutor } from './concurrency.js'
import type { DataSyncManager } from './data-sync-manager.js'
import { factorSeries } from './factor-data.js'
import { parseRange } from './factor-routes.js'

// A separate listener: no public routes, provider fallback, credentials or mutations.
// Its parent directory is provisioned by the service manager, never by a client.
export async function listenFactorSocket(path: string, manager: DataSyncManager) {
  const parent = await stat(dirname(path))
  if (!isAbsolute(path) || !parent.isDirectory() || (parent.mode & 0o027) !== 0 ||
      parent.uid !== process.getuid?.()) {
    throw new Error('EVA_FACTOR_SOCKET requires an absolute path inside a private service-owned directory')
  }
  const app = Fastify({ logger: false, exposeHeadRoutes: false, requestTimeout: 15_000 })
  const queue = new BoundedExecutor(2)
  app.get<{ Querystring: Record<string, string> }>('/series', async ({ query }, reply) => {
    const range = parseRange(query)
    const id = query.instrument_id
    if (!range || !query.start || !query.end ||
        Object.keys(query).some(k => !['instrument_id', 'start', 'end'].includes(k)) ||
        !/^cn:equity:(XSHG|XSHE|XBSE):\d{6}$/.test(id) ||
        Date.parse(range.end) - Date.parse(range.start) > 3660 * 86400000) {
      return reply.code(400).send({ detail: 'Expected one mainland stock and a date range of up to ten years.' })
    }
    const data = await queue.run(() => manager.withFactorConnection(async db => {
      await db.run('BEGIN TRANSACTION')
      try {
        const result = await factorSeries(db, id, range)
        await db.run('COMMIT')
        return result
      } catch (error) {
        await db.run('ROLLBACK')
        throw error
      }
    }))
    reply.header('cache-control', 'no-store')
    return { schema: 'eva.local-series.v1', data: { instrument_id: id, ...data } }
  })
  app.setErrorHandler((_, __, reply) => reply.code(500).send({ detail: 'Local series unavailable' }))
  await app.listen({ path })
  try {
    await chmod(path, 0o660)
  } catch (error) {
    await app.close()
    throw error
  }
  return app
}
