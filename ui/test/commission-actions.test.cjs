const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const React = require('react')

function renderPage(t, detail, status = 'DRAFT') {
  const doc = {
    id: 'commission-1', requestNo: 'CR261200004', status, saleUserId: 'sale',
    requestDate: '2026-12-03', totalCommissionAmount: 100, currentApprovalStep: 1,
    rowVersion: 1,
    details: [{ id: 'detail-1', workId: 'work-1' }],
  }
  const calls = []
  let confirmed = false
  const previousWindow = global.window
  const previousDocument = global.document
  global.window = {
    print: () => calls.push(['print']),
  }
  global.document = { title: 'Commission' }
  t.after(() => {
    if (previousWindow === undefined) delete global.window
    else global.window = previousWindow
    if (previousDocument === undefined) delete global.document
    else global.document = previousDocument
  })
  const api = Object.fromEntries(
    ['get', 'list', 'eligibleWorks', 'create', 'submit', 'approve', 'return', 'reject', 'cancel', 'payable', 'pay', 'update', 'updateCover', 'pdf']
      .map(name => [name, async (...args) => {
        calls.push([name, ...args])
        if (name === 'updateCover') Object.assign(doc, args[1], { rowVersion: doc.rowVersion + 1 })
        return name === 'get' || name === 'updateCover' ? doc : []
      }]),
  )
  const states = detail
    ? [doc, false, false, '', '100', '', '', false, false, { saleIdCardText: '', customerIdCardText: '', coverRemark: '' }]
    : [[], [doc], ['work-1'], false, false]
  let stateIndex = 0
  const mocks = {
    react: { ...React, useEffect: () => {}, useState: () => {
      const index = stateIndex++
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
    } },
    'next/navigation': { useParams: () => ({ id: doc.id }), useRouter: () => ({ push: route => calls.push(['push', route]) }) },
    '@/lib/api': {
      CommissionsAPI: api,
      UploadAPI: { upload: async (...args) => calls.push(['upload', ...args]) },
      downloadBlob: (blob, filename) => calls.push(['download', filename]),
      resolveFileUrl: value => value,
    },
    '@/store/auth': { useAuthStore: () => ({ user: { id: 'sale', role: 'admin' } }) },
    '@/lib/commissionApproval': { canApproveCommission: () => status === 'IN_REVIEW' },
    '@/components/CommissionPrint': { __esModule: true, default: () => null },
    '@/components/ConfirmDialog': {
      useConfirmDialog: () => ({
        confirm: async options => { calls.push(['confirm', options]); return confirmed ? { reason: 'เหตุผล' } : null },
        dialog: null,
      }),
    },
    '@/lib/commissionConfirm': { commissionActionConfirm: (action, requestNo) => ({ title: action, message: requestNo }) },
    'react-hot-toast': { __esModule: true, default: { success: () => {}, error: () => {}, loading: () => {} } },
  }
  const filename = path.join(__dirname, '..', 'src', 'app', '(app)', 'commissions', ...(detail ? ['[id]'] : []), 'page.tsx')
  const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', compiled)(
    name => Object.hasOwn(mocks, name) ? mocks[name] : require(name), module, module.exports,
  )
  const buttons = []
  const inputs = {}
  let coverForm
  let fileInput
  const text = node => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (Array.isArray(node)) return node.map(text).join('')
    return node?.props ? text(node.props.children) : ''
  }
  const visit = node => {
    if (Array.isArray(node)) return node.forEach(visit)
    if (!node?.props) return
    if (node.type === 'button') buttons.push(node)
    if (node.type === 'input' && node.props.type === 'file') fileInput = node
    if (node.props.name) inputs[node.props.name] = node
    if (node.type === 'form') coverForm = node
    visit(node.props.children)
  }
  const rerender = () => {
    stateIndex = 0
    buttons.length = 0
    visit(module.exports.default())
  }
  rerender()
  return {
    calls,
    buttons,
    fileInput,
    inputs,
    rerender,
    submitCover: () => coverForm.props.onSubmit({ preventDefault() {} }),
    confirm: value => { confirmed = value },
    button: label => {
      const button = buttons.find(item => (item.props['aria-label'] || text(item)) === label)
      assert.ok(button, `Missing button: ${label}`)
      return button
    },
  }
}

test('cover form saves free text after confirmation and blocks printing and submitting unsaved changes', async t => {
  const page = renderPage(t, true)
  const fields = {
    saleIdCardText: 'SALE-ID / sample',
    customerIdCardText: 'CUSTOMER-ID & sample',
    coverRemark: 'First line\nSecond line',
  }
  assert.equal(page.button('บันทึกข้อมูลใบปะหน้า').props.disabled, true)
  assert.equal(page.inputs.saleIdCardText.props.type, 'text')
  assert.equal(page.inputs.customerIdCardText.props.type, 'text')
  assert.equal(page.inputs.coverRemark.type, 'textarea')
  for (const [field, value] of Object.entries(fields)) page.inputs[field].props.onChange({ target: { value } })
  page.rerender()
  for (const label of ['พรีวิว', 'พิมพ์', 'Submit', 'อัปเดตยอดจาก WO']) assert.equal(page.button(label).props.disabled, true)
  assert.equal(page.button('บันทึกข้อมูลใบปะหน้า').props.disabled, false)
  page.confirm(false)
  page.submitCover()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(page.calls.map(call => call[0]), ['confirm'])
  page.calls.length = 0
  page.confirm(true)
  page.submitCover()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(page.calls.find(call => call[0] === 'updateCover'), ['updateCover', 'commission-1', { ...fields, rowVersion: 1 }])
  assert.equal(page.calls.some(call => call[0] === 'update'), false)
  page.rerender()
  for (const [field, value] of Object.entries(fields)) assert.equal(page.inputs[field].props.value, value)
  assert.equal(page.button('บันทึกข้อมูลใบปะหน้า').props.disabled, true)
  assert.equal(page.button('พิมพ์').props.disabled, false)
})

test('cover fields are read-only after submission', t => {
  const page = renderPage(t, true, 'IN_REVIEW')
  for (const input of Object.values(page.inputs)) assert.equal(input.props.readOnly, true)
  assert.equal(page.buttons.some(button => button.props.type === 'submit'), false)
})

async function checkConfirmation(page, label, effect) {
  const button = page.button(label)
  page.calls.length = 0
  page.confirm(false)
  await button.props.onClick()
  assert.deepEqual(page.calls.map(call => call[0]), ['confirm'], `${label} must not run when dismissed`)
  page.calls.length = 0
  page.confirm(true)
  await button.props.onClick()
  assert.equal(page.calls[0][0], 'confirm')
  assert.equal(page.calls.filter(call => call[0] === effect).length, 1, `${label} must run once after confirmation`)
}

test('detail buttons confirm printing, draft actions and back navigation', async t => {
  const page = renderPage(t, true)
  for (const [label, effect] of [
    ['พิมพ์', 'download'], ['Submit', 'submit'], ['อัปเดตยอดจาก WO', 'update'],
    ['Cancel', 'cancel'], ['กลับไปหน้ารายการ Commission', 'push'],
  ]) await checkConfirmation(page, label, effect)
  page.calls.length = 0
  await page.button('พิมพ์').props.onClick()
  assert.deepEqual(page.calls.find(call => call[0] === 'download'), ['download', 'CR261200004.pdf'])
  assert.equal(page.button('พิมพ์').props.className, 'btn-outline')
  assert.equal(page.button('อัปเดตยอดจาก WO').props.className, 'btn-outline')
  assert.equal(page.button('Cancel').props.className, 'btn-danger')
})

test('detail approval and payment buttons require confirmation', async t => {
  for (const [status, buttons] of [
    ['IN_REVIEW', [['Approve ขั้น 1', 'approve'], ['Return', 'return'], ['Reject', 'reject'], ['Cancel', 'cancel']]],
    ['APPROVED', [['Mark as Payable', 'payable']]],
    ['PAYABLE', [['บันทึก Paid', 'pay']]],
  ]) {
    await t.test(status, async t => {
      const page = renderPage(t, true, status)
      for (const [label, effect] of buttons) await checkConfirmation(page, label, effect)
    })
  }
})

test('return and reject send the reason entered in the dialog', async t => {
  const page = renderPage(t, true, 'IN_REVIEW')
  page.confirm(true)
  for (const label of ['Return', 'Reject']) {
    page.calls.length = 0
    await page.button(label).props.onClick()
    assert.equal(page.calls.find(call => call[0] === label.toLowerCase()).at(-1), 'เหตุผล')
  }
})

test('attachment upload is cancelled without uploading and can be selected again', async t => {
  const page = renderPage(t, true)
  for (const confirmed of [false, true]) {
    page.calls.length = 0
    page.confirm(confirmed)
    const target = { files: [{ name: 'commission.pdf' }], value: 'commission.pdf' }
    page.fileInput.props.onChange({ target })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(target.value, '')
    assert.equal(page.calls[0][0], 'confirm')
    assert.equal(page.calls.filter(call => call[0] === 'upload').length, confirmed ? 1 : 0)
  }
})

test('list creation and row actions require confirmation', async t => {
  for (const [status, buttons] of [
    ['DRAFT', [['สร้างใบเบิก (1)', 'create'], ['Submit', 'submit'], ['Cancel', 'cancel']]],
    ['IN_REVIEW', [['Approve', 'approve'], ['Return', 'return'], ['Reject', 'reject'], ['Cancel', 'cancel']]],
  ]) {
    await t.test(status, async t => {
      const page = renderPage(t, false, status)
      for (const [label, effect] of buttons) await checkConfirmation(page, label, effect)
      assert.ok(page.buttons.every(button => !button.props.className?.includes('btn-secondary')))
    })
  }
})
