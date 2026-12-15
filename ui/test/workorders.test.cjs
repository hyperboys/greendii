const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const root = path.resolve(__dirname, '..', '..')
const sourceRoot = path.join(root, 'ui', 'src')
const modules = new Map()

function loadUiModule(relativePath, extraSource = '') {
  if (modules.has(relativePath)) return modules.get(relativePath)
  const filename = path.join(sourceRoot, relativePath)
  const source = fs.readFileSync(filename, 'utf8') + extraSource
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText
  const module = { exports: {} }
  const localRequire = name => {
    if (name === '@/lib/api') return { resolveFileUrl: value => value }
    if (name.startsWith('@/')) return loadUiModule(`${name.slice(2)}.ts`)
    return require(name)
  }
  new Function('require', 'module', 'exports', compiled)(localRequire, module, module.exports)
  modules.set(relativePath, module.exports)
  return module.exports
}

const timezone = loadUiModule('lib/timezone.ts')
const items = loadUiModule('lib/workOrderItems.ts')
const print = loadUiModule('components/WorkOrderPrint.tsx', '\nexport { splitItemIntoFragments, canFitSinglePage }\n')
const { parseBangkokDate } = require('../../api/src/lib/timezone')
const routeSource = fs.readFileSync(path.join(root, 'api', 'src', 'routes', 'workorders.js'), 'utf8')

function loadRouteFunction(name) {
  const start = routeSource.indexOf(`function ${name}(`)
  assert.ok(start >= 0, name)
  const remaining = routeSource.slice(start)
  const end = remaining.search(/\n(?:async )?function /)
  assert.ok(end > 0, name)
  return vm.runInNewContext(`(${remaining.slice(0, end).trim()})`, {
    stripQuotationNoteMeta: loadStripQuotationNoteMeta,
  })
}

const loadStripQuotationNoteMeta = note => {
  const tokenIndex = note.indexOf('__QO_NOTE_META__')
  return tokenIndex < 0 ? note : note.slice(0, tokenIndex).trimEnd()
}
const saveItems = loadRouteFunction('normalizeWorkOrderItems')

test('work order print keeps all sections on one page when measured content fits', () => {
  assert.equal(print.canFitSinglePage(1000, 200, 30, [280, 260], 170), true)
  assert.equal(print.canFitSinglePage(1000, 200, 30, [280, 271], 170), false)
})

test('QC, installation and due dates survive repeated edit/save cycles in any browser timezone', () => {
  const originalTz = process.env.TZ
  try {
    for (const zone of ['UTC', 'Asia/Bangkok', 'America/Los_Angeles']) {
      process.env.TZ = zone
      for (const day of ['2026-11-06', '2026-11-07', '2026-11-10', '2027-01-01', '2028-02-29']) {
        let stored = parseBangkokDate(day).toISOString()
        for (let cycle = 0; cycle < 5; cycle += 1) {
          const input = timezone.toBangkokDateInput(stored)
          assert.equal(input, day)
          const [year, month, date] = day.split('-')
          assert.equal(timezone.formatBangkokDate(stored), `${date}/${month}/${year}`)
          stored = parseBangkokDate(input).toISOString()
        }
      }
    }
  } finally {
    if (originalTz === undefined) delete process.env.TZ
    else process.env.TZ = originalTz
  }
  assert.equal(timezone.toBangkokDateInput('2026-11-06'), '2026-11-06')
  assert.equal(timezone.toBangkokDateInput(null), '')
  assert.equal(timezone.toBangkokDateInput('invalid'), '')
})

test('revision fallback preserves stored QC and installation timestamps', () => {
  const fallback = routeSource.slice(
    routeSource.indexOf('          qcDateValue = qcDate ||'),
    routeSource.indexOf('          remarkValue = remark ?? prevActiveWo.remark'),
  )
  const qcExpression = routeSource.match(/qcDate: ([^\n]+qcDateValue[^\n]+),/)[1]
  const installExpression = routeSource.match(/installDate: ([^\n]+installDateValue[^\n]+),/)[1]
  const revise = new Function('prevActiveWo', 'qcDate', 'installDate', 'parseBangkokDate', `
    let qcDateValue, installDateValue;
    ${fallback}
    return { qcDate: ${qcExpression}, installDate: ${installExpression} };
  `)
  const stored = { qcDate: parseBangkokDate('2026-11-06'), installDate: parseBangkokDate('2026-11-07') }
  const unchanged = revise(stored, undefined, undefined, parseBangkokDate)
  assert.equal(unchanged.qcDate.getTime(), stored.qcDate.getTime())
  assert.equal(unchanged.installDate.getTime(), stored.installDate.getTime())
  const changed = revise(stored, '2026-11-08', '2026-11-09', parseBangkokDate)
  assert.equal(timezone.toBangkokDateInput(changed.qcDate), '2026-11-08')
  assert.equal(timezone.toBangkokDateInput(changed.installDate), '2026-11-09')
})

for (const detailBeforeNote of [false, true]) {
  test(`save/reopen/preview preserves notes ${detailBeforeNote ? 'below' : 'above'} detail rows`, () => {
    const rows = ['Site Expenses', 'Transportation', 'Exclude', '- Temporary Partition']
      .map(desc => ({ desc, qty: null, unit: '' }))
    let item = {
      seq: 1, desc: 'Indirect Cost', qty: 1, unit: 'Lot', images: [],
      ...items.stringifyWorkOrderDetailRows(rows, {
        detailBeforeNote,
        noteBlocks: [{ text: 'Door note\nSecond note line' }],
      }),
    }
    for (let cycle = 0; cycle < 3; cycle += 1) {
      item = items.mapWorkOrderItems(JSON.parse(JSON.stringify(saveItems(items.normalizeWorkOrderItems([item])))))[0]
      assert.equal(items.parseWorkOrderDetailBeforeNote(item.note), detailBeforeNote)
      const previewRows = print.splitItemIntoFragments(item, 0).flatMap(fragment => fragment.detailRows.map(row => row.desc))
      const notes = ['Door note', 'Second note line']
      assert.deepEqual(previewRows, detailBeforeNote ? [...rows.map(row => row.desc), ...notes] : [...notes, ...rows.map(row => row.desc)])
      assert.equal(item.qty, 1)
      assert.equal(item.unit, 'Lot')
    }
  })
}

test('section order survives saving before the first note is added', () => {
  let item = {
    seq: 0, desc: 'Indirect Cost', qty: 1, unit: 'Lot', images: [],
    ...items.stringifyWorkOrderDetailRows([{ desc: 'Site Expenses', qty: null, unit: '' }], { detailBeforeNote: true }),
  }
  item = items.mapWorkOrderItems(JSON.parse(JSON.stringify(saveItems([item]))))[0]
  assert.equal(items.parseWorkOrderDetailBeforeNote(item.note), true)
  item = {
    ...item,
    ...items.stringifyWorkOrderDetailRows(item.detailRows, {
      detailBeforeNote: items.parseWorkOrderDetailBeforeNote(item.note),
      noteBlocks: ['Added later'],
    }),
  }
  item = JSON.parse(JSON.stringify(saveItems([item])))[0]
  const previewRows = print.splitItemIntoFragments(item, 0).flatMap(fragment => fragment.detailRows.map(row => row.desc))
  assert.deepEqual(previewRows, ['Site Expenses', 'Added later'])
})

test('legacy items without metadata retain their detail lines', () => {
  const item = { desc: 'Legacy', note: 'Detail one\nDetail two', qty: 1, unit: 'Lot' }
  const saved = JSON.parse(JSON.stringify(saveItems([item])))[0]
  const previewRows = print.splitItemIntoFragments(saved, 0).flatMap(fragment => fragment.detailRows.map(row => row.desc))
  assert.deepEqual(previewRows, ['Detail one', 'Detail two'])
  assert.equal(items.parseWorkOrderDetailBeforeNote(saved.note), false)
})

test('inserting a work order item keeps the selected position and resequences saved items', () => {
  const original = Array.from({ length: 20 }, (_, index) => ({
    ...items.createEmptyWorkOrderItem(index),
    desc: `Item ${index + 1}`,
  }))

  const inserted = items.insertWorkOrderItem(original, 16)
  inserted[16] = { ...inserted[16], desc: 'Inserted item' }

  assert.equal(inserted[16].desc, 'Inserted item')
  assert.equal(inserted[17].desc, 'Item 17')
  assert.equal(inserted[20].desc, 'Item 20')
  assert.equal(original.length, 20)

  const saved = items.normalizeWorkOrderItems(inserted)
  assert.equal(saved[16].desc, 'Inserted item')
  assert.equal(saved[16].seq, 16)
  assert.equal(saved[17].desc, 'Item 17')
  assert.equal(saved[17].seq, 17)
  assert.equal(saved[20].desc, 'Item 20')
  assert.equal(saved[20].seq, 20)
})

test('work order read and closed filters default to all, reset pagination, and clear with other filters', async () => {
  const filename = path.join(sourceRoot, 'app', '(app)', 'workorders', 'page.tsx')
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    fileName: filename,
  }).outputText
  let state, defaults
  let effects = []
  const requests = []
  const module = { exports: {} }
  const mocks = {
    react: {
      useState: value => [value, () => {}],
      useEffect: effect => effects.push(effect),
    },
    'next/navigation': { useRouter: () => ({ push() {} }) },
    '@/lib/api': {
      UsersAPI: { list: async () => [] },
      WorkOrdersAPI: {
        listPage: async params => {
          requests.push(params)
          return { rows: [], page: Number(params.page), totalPages: 4 }
        },
      },
    },
    '@/store/auth': { useAuthStore: () => ({ user: { role: 'admin' } }) },
    '@/store/settings': { useSettingsStore: () => ({ hasPerm: () => false }) },
    '@/types': loadUiModule('types/index.ts'),
    '@/lib/persistentListState': {
      usePersistentListState: (_key, initial) => {
        defaults = initial
        state ||= initial
        return {
          state, hydrated: true,
          setState: update => { state = update(state) },
          clear: () => { state = defaults },
        }
      },
    },
    'react-hot-toast': { default: { error: message => assert.fail(message) } },
    '@/components/ListPager': { default: () => null },
  }
  const localRequire = name => Object.hasOwn(mocks, name) ? mocks[name]
    : name.startsWith('@/') ? loadUiModule(`${name.slice(2)}.ts`) : require(name)
  new Function('require', 'module', 'exports', compiled)(localRequire, module, module.exports)
  const elements = node => {
    if (!node || typeof node !== 'object') return []
    return [node, ...[node.props?.children].flat(Infinity).flatMap(elements)]
  }
  const render = async () => {
    effects = []
    const tree = module.exports.default()
    effects.forEach(effect => effect())
    await Promise.resolve()
    return elements(tree)
  }
  let nodes = await render()
  const readSelect = () => nodes.find(node => node.props?.['aria-label'] === 'สถานะการอ่าน')
  assert.equal(readSelect().props.value, '')
  assert.equal(requests.at(-1).isRead, undefined)
  assert.deepEqual(elements(readSelect()).filter(node => node.type === 'option').map(node => node.props.children),
    ['ทั้งหมด', 'ยังไม่ได้เปิดอ่าน', 'อ่านแล้ว'])
  const closedSelect = () => nodes.find(node => node.props?.['aria-label'] === 'สถานะปิดงาน')
  assert.equal(closedSelect().props.value, '')
  assert.equal(requests.at(-1).isClosed, undefined)
  assert.deepEqual(elements(closedSelect()).filter(node => node.type === 'option').map(node => node.props.children),
    ['ทั้งหมด', 'ปิดงาน', 'ยังไม่ปิดงาน'])

  for (const [select, key] of [[readSelect, 'isRead'], [closedSelect, 'isClosed']]) {
    for (const value of ['false', 'true', '']) {
      state = { ...state, pagination: { ...state.pagination, page: 3 } }
      select().props.onChange({ target: { value } })
      assert.equal(state.pagination.page, 1)
      nodes = await render()
      assert.equal(requests.at(-1)[key], value || undefined)
    }
  }
  state = { ...state, filters: { search: 'Project', statusFilter: 'approved', salesFilter: 'sales-1', readFilter: 'false', closedFilter: 'true' } }
  nodes = await render()
  assert.deepEqual(requests.at(-1), { q: 'Project', status: 'approved', salesId: 'sales-1', isRead: 'false', isClosed: 'true', page: '1', pageSize: '20' })
  nodes.find(node => node.type === 'button' && node.props.children === 'ล้าง').props.onClick()
  assert.equal(state.filters.readFilter, '')
  assert.equal(state.filters.closedFilter, '')
  assert.deepEqual(requests.at(-1), { page: '1', pageSize: '20' })

  // Previously saved list state may not include the read or closed filter.
  state = { ...defaults, filters: { search: '', statusFilter: '', salesFilter: '' } }
  nodes = await render()
  assert.equal(readSelect().props.value, '')
  assert.equal(closedSelect().props.value, '')
  assert.equal(requests.at(-1).isRead, undefined)
  assert.equal(requests.at(-1).isClosed, undefined)
})

test('work order API filters per-user read logs before pagination and rejects invalid status', async () => {
  const { getPagination, paginated } = require('../../api/src/lib/pagination')
  const documents = [
    { id: 'read-1', active: true, status: 'approved', salesId: 'sales-1', project: 'Project', readLogs: [{ id: 'log-1', userId: 'current' }] },
    { id: 'read-2', active: true, status: 'approved', salesId: 'sales-1', project: 'Project', readLogs: [{ id: 'log-2', userId: 'current' }] },
    { id: 'other-read', active: true, status: 'draft', salesId: 'sales-2', project: 'Other', readLogs: [{ id: 'log-3', userId: 'other' }] },
    { id: 'unread', active: true, status: 'approved', salesId: 'sales-1', project: 'Project', readLogs: [] },
    { id: 'inactive', active: false, readLogs: [] },
  ]
  const matches = (doc, where) => Object.entries(where).every(([key, value]) => {
    if (key === 'readLogs') {
      const found = doc.readLogs.some(log => log.userId === (value.some || value.none).userId)
      return value.some ? found : !found
    }
    if (key === 'OR') return value.some(clause => Object.entries(clause).some(([field, filter]) =>
      String(doc[field] || '').toLowerCase().includes(filter.contains.toLowerCase())))
    return doc[key] === value
  })
  const prisma = {
    workOrder: {
      findMany: async ({ where, include, skip = 0, take }) => documents.filter(doc => matches(doc, where))
        .slice(skip, take === undefined ? undefined : skip + take)
        .map(doc => ({ ...doc, readLogs: doc.readLogs.filter(log => log.userId === include.readLogs.where.userId) })),
      count: async ({ where }) => documents.filter(doc => matches(doc, where)).length,
    },
    $transaction: promises => Promise.all(promises),
  }
  const start = routeSource.indexOf("router.get('/', authenticate, ")
  const end = routeSource.indexOf('\n});', start)
  const handler = vm.runInNewContext(`(${routeSource.slice(start + "router.get('/', authenticate, ".length, end + 2)})`, {
    prisma, getPagination, paginated,
    withQuotationIds: item => item,
    createHttpError: (status, message) => Object.assign(new Error(message), { status }),
  })
  const request = async (query, userId = 'current') => {
    let result, error
    await handler({ query, user: { id: userId } }, { json: value => { result = value } }, value => { error = value })
    return { result: JSON.parse(JSON.stringify(result ?? null)), error }
  }
  assert.deepEqual((await request({})).result.map(doc => doc.id), ['read-1', 'read-2', 'other-read', 'unread'])
  assert.deepEqual((await request({ isRead: 'true' })).result.map(doc => doc.id), ['read-1', 'read-2'])
  assert.deepEqual((await request({ isRead: 'false' })).result.map(doc => doc.id), ['other-read', 'unread'])
  assert.deepEqual((await request({ isRead: 'true' }, 'other')).result.map(doc => doc.id), ['other-read'])
  const page = (await request({ isRead: 'true', page: '2', pageSize: '1' })).result
  assert.equal(page.total, 2)
  assert.equal(page.totalPages, 2)
  assert.deepEqual(page.data.map(doc => doc.id), ['read-2'])
  assert.equal(page.data[0].isRead, true)
  const combined = (await request({ isRead: 'false', status: 'approved', salesId: 'sales-1', q: 'Project', page: '1', pageSize: '1' })).result
  assert.equal(combined.total, 1)
  assert.equal(combined.data[0].id, 'unread')
  assert.equal(combined.data[0].isRead, false)
  for (const isRead of ['invalid', '', ['true', 'false']]) {
    const invalid = await request({ isRead })
    assert.equal(invalid.error.status, 400)
    assert.equal(invalid.result, null)
  }
})
