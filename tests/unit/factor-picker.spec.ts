import { describe, expect, it } from 'vitest'

import { factorClient } from '../../packages/transport-http/src/factor-client.js'
import { factorFields } from '../../packages/transport-http/src/factor-import.js'

// Run the actual embedded script with no network or storage. The initial
// coverage request stays pending while we supply a small in-memory series.
function picker(rows: object[]) {
  const nodes = new Map()
  function element(id: string) {
    if (!nodes.has(id)) nodes.set(id, {
      focus() {}, add() {}, append() {}, replaceChildren() {}, setAttribute() {}, removeAttribute() {},
      value: '', children: [], querySelectorAll: () => [{}, {}],
    })
    return nodes.get(id)
  }
  const document = {
    getElementById: element, querySelectorAll: () => [], createElement: () => ({}), addEventListener() {},
  }
  const run = new Function('document', 'Option', 'fields', 'fetch', 'rows', factorClient + `
    state.rows=rows;
    state.data={events:[]};
    state.options=coverageOptions();
    return {
      status:(group,field='')=>coverageLabel(state.options.find(o=>o.group===group&&o.field===field)),
      find:term=>{search.value=term;showOptions();return options.map(o=>o.field||o.group)},
      choose, switchGroup
    };
  `)
  return { ...run(document, class {}, factorFields, () => new Promise(() => {}), rows), element }
}

const daily = { has_bar: true, issues: [], evidence: [], open: 1, high: 1, low: 1, close: 1, volume: 100, amount: 100 }

describe('factor selection and coverage', () => {
  it('distinguishes partial rows, no values, valid zeroes and complete prices', () => {
    const { status } = picker([{ ...daily, extra: { pb: 1, is_st: 0 } }, daily])
    expect(status('daily')).toContain('完整')
    expect(status('shares')).toContain('无记录')
    expect(status('valuation')).toContain('0 / 2 日')
    expect(status('valuation')).toContain('部分缺失')
    expect(status('status', 'is_st')).toContain('1 / 2 日')
    expect(status('financial')).toContain('无记录')
  })

  it('uses observed financial dates and distinguishes unfinished minutes', () => {
    const { status } = picker([
      { ...daily, records: 5, complete_records: 5, extra: { roe: 0, roa: 0, gross_margin: 0 } },
      { ...daily, records: 2, complete_records: 1 },
      { ...daily, extra: { roe: 0.05 } },
    ])
    expect(status('financial')).toContain('1 / 2 观察日')
    expect(status('financial', 'roe')).toContain('2 / 2 观察日')
    expect(status('minutes')).toContain('1 / 3 日')
    expect(status('minutes')).toContain('部分缺失')
  })

  it('searches both fields and categories and applies selection to the detail grid', () => {
    const { find, choose, element, switchGroup } = picker([{ ...daily, extra: { pe_ttm: 9 } }])
    expect(find('')).toHaveLength(8)
    expect(find('换手率')).toEqual(['turnover_rate'])
    expect(find('复权价格')).toEqual(['adjusted'])
    expect(find('无匹配')).toEqual([])
    expect(find('PE')).toEqual(['pe_ttm'])
    element('missing').checked = true
    choose(0)
    expect(element('factor-panel').hidden).toBe(true)
    expect(element('missing').checked).toBe(false)
    expect(element('title').textContent).toBe('估值指标')
    expect(element('grid').innerHTML).toContain('市盈率 TTM')
    expect(element('grid').innerHTML).not.toContain('市净率')
    switchGroup('matrix')
    expect(element('factor-selected').innerHTML).toContain('按日对照')
  })
})
