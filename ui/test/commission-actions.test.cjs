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
    ['get', 'list', 'eligibleWorks', 'create', 'submit', 'approve', 'return', 'reject', 'cancel', 'payable', 'pay', 'update', 'pdf']
      .map(name => [name, async (...args) => { calls.push([name, ...args]); return name === 'get' ? doc : [] }]),
  )
  const states = detail
    ? [doc, false, false, '', '100', '', '', false, false]
    : [[], [doc], ['work-1'], false, false]
  let stateIndex = 0
  const mocks = {
    react: { ...React, useEffect: () => {}, useState: () => [states[stateIndex++], () => {}] },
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
  const tree = module.exports.default()
  const buttons = []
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
    visit(node.props.children)
  }
  visit(tree)
  return {
    calls,
    buttons,
    fileInput,
    confirm: value => { confirmed = value },
    button: label => {
      const button = buttons.find(item => (item.props['aria-label'] || text(item)) === label)
      assert.ok(button, `Missing button: ${label}`)
      return button
    },
  }
}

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
