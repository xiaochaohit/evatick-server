import type { DuckDBConnection } from '@duckdb/node-api'

export const factorFields: Record<string, { label: string; unit: string }> = {
  pre_close: { label: '当日参考前收', unit: '元/股' },
  turnover_rate: { label: '换手率', unit: '小数' },
  is_st: { label: '风险警示', unit: '0/1' },
  suspended: { label: '停牌', unit: '0/1' },
  limit_up: { label: '涨停价', unit: '元/股' },
  limit_down: { label: '跌停价', unit: '元/股' },
  total_mv: { label: '总市值', unit: '元' },
  float_mv: { label: '流通市值', unit: '元' },
  float_shares: { label: '流通股本', unit: '股' },
  pe_ttm: { label: '市盈率 TTM', unit: '倍' },
  pb: { label: '市净率', unit: '倍' },
  ps_ttm: { label: '市销率 TTM', unit: '倍' },
  dividend_yield: { label: '股息率', unit: '小数' },
  roe: { label: '净资产收益率', unit: '小数' },
  roa: { label: '总资产收益率', unit: '小数' },
  gross_margin: { label: '毛利率', unit: '小数' },
}

export class FactorImportError extends Error {
  override name = 'FactorImportError'
}

export async function ensureFactorTables(db: DuckDBConnection): Promise<void> {
  await db.run(`
    CREATE TABLE IF NOT EXISTS factor_observations (
      instrument_id VARCHAR NOT NULL,
      trading_date DATE NOT NULL,
      field VARCHAR NOT NULL,
      value DOUBLE NOT NULL,
      available_date DATE NOT NULL,
      source VARCHAR NOT NULL,
      imported_at TIMESTAMP NOT NULL DEFAULT current_timestamp,
      PRIMARY KEY (instrument_id, trading_date, field, available_date),
      CHECK (available_date >= trading_date AND isfinite(value))
    )
  `)
}

const columns = ['instrument_id', 'trading_date', 'field', 'value', 'available_date', 'source']

// Consume one CSV cell at a time, including escaped quotes, commas and line breaks inside quotes.
function* csvRows(input: string): Generator<string[]> {
  const cell = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/y
  const csv = input.replace(/^\uFEFF/, '').trimEnd()
  let row: string[] = []
  let record = 1
  while (true) {
    const match = cell.exec(csv)
    if (!match || row.length === columns.length) {
      throw new FactorImportError(`第 ${record} 行 CSV 格式错误，请检查引号和列数`)
    }
    row.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim())
    if (match[3] === ',') continue
    yield row
    if (!match[3]) return
    row = []
    record++
  }
}

function validDate(date: string): boolean {
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || date.startsWith('0000')) return false
  const parsed = new Date(date)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
}

function validValue(field: string, value: number): boolean {
  if (!Number.isFinite(value)) return false
  switch (field) {
    case 'is_st':
    case 'suspended':
      return value === 0 || value === 1
    case 'pre_close':
    case 'limit_up':
    case 'limit_down':
    case 'total_mv':
    case 'float_mv':
      return value > 0
    case 'float_shares':
      return Number.isSafeInteger(value) && value > 0
    case 'turnover_rate':
    case 'dividend_yield':
      return value >= 0
    default:
      return true
  }
}

function parseBatch(csv: string) {
  if (typeof csv !== 'string' || csv.includes('\0')) throw new FactorImportError('请提供有效的 CSV 文本')
  const records = csvRows(csv)
  const header = records.next().value
  if (columns.some((name, i) => header?.[i] !== name)) {
    throw new FactorImportError(`表头需依次为 ${columns.join(',')}`)
  }
  const batch = []
  const keys = new Set<string>()
  for (const row of records) {
    if (batch.length >= 5000) throw new FactorImportError('一次最多导入 5000 行数据')
    const line: number = batch.length + 2
    const [instrument_id, trading_date, field, raw, available_date, source] = row
    if (row.length !== columns.length) throw new FactorImportError(`第 ${line} 行必须有六列`)
    if (!/^cn:equity:(XSHG|XSHE|XBSE):\d{6}$/.test(instrument_id)) {
      throw new FactorImportError(`第 ${line} 行需要标准 A 股标的 ID`)
    }
    if (!validDate(trading_date) || !validDate(available_date) || available_date < trading_date) {
      throw new FactorImportError(`第 ${line} 行日期无效或可用日期早于数据日期`)
    }
    if (!Object.hasOwn(factorFields, field)) throw new FactorImportError(`第 ${line} 行字段不受支持`)
    const value = Number(raw)
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(raw) || !validValue(field, value)) {
      throw new FactorImportError(`第 ${line} 行 ${field} 数值无效，单位为${factorFields[field].unit}`)
    }
    if (!source) throw new FactorImportError(`第 ${line} 行缺少数据来源`)
    const key = [instrument_id, trading_date, field, available_date].join('|')
    if (keys.has(key)) throw new FactorImportError(`第 ${line} 行与本批其他记录的字段版本重复`)
    keys.add(key)
    batch.push({ line, instrument_id, trading_date, field, value, available_date, source })
  }
  if (!batch.length) throw new FactorImportError('请提供至少一行数据')
  return batch
}

// Bind the complete batch once per statement. No CSV text or filenames are interpolated into SQL.
const incoming = `WITH incoming AS (
  SELECT entry.* FROM unnest($batch::JSON::STRUCT(
    line INTEGER, instrument_id VARCHAR, trading_date DATE, field VARCHAR,
    value DOUBLE, available_date DATE, source VARCHAR
  )[]) AS t(entry)
)`

export async function importFactors(db: DuckDBConnection, csv: string, commit: boolean) {
  const batch = parseBatch(csv)
  const parameters = { batch: JSON.stringify(batch) }
  const issues = await db.runAndReadAll(`
    ${incoming}
    SELECT b.line, i.instrument_id IS NULL AS unknown_instrument
    FROM incoming b
    LEFT JOIN instruments i ON i.instrument_id = b.instrument_id AND i.instrument_type = 'equity'
    LEFT JOIN factor_observations f ON f.instrument_id = b.instrument_id
      AND f.trading_date = b.trading_date AND f.field = b.field AND f.available_date = b.available_date
    WHERE i.instrument_id IS NULL OR f.instrument_id IS NOT NULL
    ORDER BY b.line LIMIT 1
  `, parameters)
  const issue = issues.getRowObjectsJson()[0]
  if (issue) {
    const reason = issue.unknown_instrument ? '标的不在本地 A 股目录' : '该字段版本已存在，请核对可用日期'
    throw new FactorImportError(`第 ${issue.line} 行${reason}`)
  }
  if (commit === true) {
    // A single INSERT is atomic. The primary key also guards against concurrent submissions.
    try {
      await db.run(`
        ${incoming}
        INSERT INTO factor_observations (instrument_id, trading_date, field, value, available_date, source)
        SELECT instrument_id, trading_date, field, value, available_date, source FROM incoming
      `, parameters)
    } catch (error) {
      if (error instanceof Error && /duplicate key|primary key.*violat/i.test(error.message)) {
        throw new FactorImportError('存在重复字段版本，请重新预览')
      }
      throw error
    }
  }
  const dates = batch.map(row => row.trading_date).sort()
  return {
    count: batch.length,
    fields: [...new Set(batch.map(row => row.field))].sort(),
    first_date: dates[0],
    last_date: dates[dates.length - 1],
  }
}
