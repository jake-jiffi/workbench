import { expect, test } from 'claude-code/testing'

import { setup, toolDefs } from './kit'

// left_undone_list is 40 items a page, so a store of any size can be read to the end. Same sort and scoping as before.

const LIST = 'mcp__workbench__left_undone_list'
const call = ($: any, input: Record<string, unknown> = {}) => $.tool.call({ tool: LIST, tool_use_id: `u-${Math.random()}`, ...input })
const said = (r: any): string => (typeof r?.result === 'string' ? r.result : '')
const ALPHA = '/work/alpha'
const BETA = '/work/beta'

// Item n was first seen n seconds in, so the list (oldest first) runs U1, U2, ... in order.
const item = (n: number, root = ALPHA) => ({
  id: `U${n}`, key: `loose end number ${n}`, kind: 'manual', tag: 'Note', text: `Loose end number ${n}`, sources: [{ label: 'orchestrator' }], refs: [],
  confidence: 'high', firstAt: 1_762_000_000_000 + n * 1000, lastAt: 1_762_000_000_000 + n * 1000, seen: 1, status: 'open', sessionId: 's0', root,
})
const start = async ($: any, on: any, items: unknown[]) =>
  setup($, on, { root: ALPHA, store: { 'undone.v1': { v: 1, counter: items.length, items, tombstones: [] } } })
const ids = (text: string) => text.split('\n').filter(l => /^U\d+ /.test(l)).map(l => l.split(' ')[0])
const body = (text: string) => text.split('\n').slice(0, -1)
const footer = (text: string) => text.split('\n').at(-1)

test('the tool takes an optional page, in its schema', async ($: any, on: any) => {
  await start($, on, [])
  const def = toolDefs.find(d => d.name === 'left_undone_list') as any
  expect(def.inputSchema.properties.page).toMatchObject({ type: 'integer', minimum: 1 })
  expect(def.inputSchema.required).toBeUndefined()
})

test('no items: nothing is left undone, whatever the page', async ($: any, on: any) => {
  await start($, on, [])
  expect(said(await call($))).toBe('Nothing is left undone.')
  expect(said(await call($, { page: 3 }))).toBe('Nothing is left undone.')
})

test('exactly 40 items fit on one page, which says it is the end', async ($: any, on: any) => {
  await start($, on, Array.from({ length: 40 }, (_, i) => item(i + 1)))
  const first = said(await call($))
  expect(ids(first)).toHaveLength(40)
  expect(footer(first)).toBe('(1-40 of 40, the end)')
  expect(first).toContain('U1 [Note, orchestrator] Loose end number 1')
  const out = await call($, { page: 2 })
  expect(out.isError).toBe(true)
  expect(said(out)).toBe('No page 2: 40 open items make 1 page.')
})

test('41 items: 40 on the first page and the 41st on the second', async ($: any, on: any) => {
  await start($, on, Array.from({ length: 41 }, (_, i) => item(i + 1)))
  const first = said(await call($))
  expect(ids(first)).toHaveLength(40)
  expect(ids(first).at(-1)).toBe('U40')
  expect(footer(first)).toBe('(1-40 of 41: page 2 for the rest)')
  const second = said(await call($, { page: 2 }))
  expect(ids(second)).toEqual(['U41'])
  expect(footer(second)).toBe('(41-41 of 41, the end)')
})

test('93 items over three pages: every item once, in order, with where each page ends', async ($: any, on: any) => {
  await start($, on, Array.from({ length: 93 }, (_, i) => item(i + 1)))
  const pages = [said(await call($)), said(await call($, { page: 2 })), said(await call($, { page: 3 }))]
  expect(footer(pages[0])).toBe('(1-40 of 93: page 2 for the rest)')
  expect(footer(pages[1])).toBe('(41-80 of 93: page 3 for the rest)')
  expect(footer(pages[2])).toBe('(81-93 of 93, the end)')
  expect(pages.map(p => ids(p).length)).toEqual([40, 40, 13])
  expect(pages.flatMap(ids)).toEqual(Array.from({ length: 93 }, (_, i) => `U${i + 1}`))
  // No page argument is page 1, and a page given as text is the same number.
  expect(said(await call($, { page: 1 }))).toBe(pages[0])
  expect(said(await call($, { page: '2' }))).toBe(pages[1])
  // No line is the old "(and N more)" any longer.
  expect(pages.join('\n')).not.toContain('more)')
})

test('a bad page is said plainly, and an out-of-range page says how many there are', async ($: any, on: any) => {
  await start($, on, Array.from({ length: 93 }, (_, i) => item(i + 1)))
  for (const page of [0, -1, 1.5, 'x', 'two', NaN]) {
    const out = await call($, { page })
    expect(out.isError).toBe(true)
    expect(said(out)).toMatch(/is not a page number\. Give a whole number from 1\.$/)
  }
  const past = await call($, { page: 4 })
  expect(past.isError).toBe(true)
  expect(said(past)).toBe('No page 4: 93 open items make 3 pages.')
  expect(ids(said(past))).toEqual([])
})

test("another workspace's items never appear, and do not count towards a page", async ($: any, on: any) => {
  const mine = Array.from({ length: 41 }, (_, i) => item(i + 1))
  const theirs = Array.from({ length: 60 }, (_, i) => item(100 + i, BETA))
  await start($, on, [...theirs.slice(0, 30), ...mine, ...theirs.slice(30)])
  const listed = [said(await call($)), said(await call($, { page: 2 }))]
  const shown = listed.flatMap(ids)
  expect(shown).toHaveLength(41)
  expect(shown.every(id => Number(id.slice(1)) <= 41)).toBe(true)
  expect(footer(listed[0])).toBe('(1-40 of 41: page 2 for the rest)')
  expect(footer(listed[1])).toBe('(41-41 of 41, the end)')
  const out = await call($, { page: 3 })
  expect(said(out)).toBe('No page 3: 41 open items make 2 pages.')
})

test('a flagged item still goes to the top of page 1', async ($: any, on: any) => {
  const items: any[] = Array.from({ length: 50 }, (_, i) => item(i + 1))
  items[44] = { ...items[44], flag: '#9 merged or closed' }
  await start($, on, items)
  const first = said(await call($))
  expect(body(first)[0]).toContain('U45')
  expect(body(first)[0]).toContain('(#9 merged or closed)')
  expect(ids(first)).toHaveLength(40)
})
