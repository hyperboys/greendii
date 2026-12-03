const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

function loadModule(relativePath) {
  const filename = path.join(__dirname, '..', 'src', relativePath)
  const source = fs.readFileSync(filename, 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    fileName: filename,
  }).outputText
  const module = { exports: {} }
  const localRequire = name => name === '@/lib/timezone' ? loadModule('lib/timezone.ts') : require(name)
  new Function('require', 'module', 'exports', compiled)(localRequire, module, module.exports)
  return module.exports
}

const CommissionPrint = loadModule('components/CommissionPrint.tsx').default
const log = (action, step, id, signature, actedAt) => ({
  action, step, approverId: id, actedAt,
  approver: { id, fullName: `${id} User`, signatureText: signature },
})
const render = (status, approvalLogs, details = [], cover = {}) => renderToStaticMarkup(React.createElement(CommissionPrint, {
  doc: {
    requestNo: 'CR1',
    requestDate: '2026-12-01T00:00:00Z',
    saleUserId: 'sale',
    saleUser: { fullName: 'sale User' },
    status,
    approvalFlowSnapshot: [['sale_mgr'], ['director']],
    approvalLogs,
    details,
    ...cover,
  },
}))

test('cover renders free-text identity fields and multiline remarks as escaped text', () => {
  const html = render('DRAFT', [], [], {
    saleIdCardText: 'SALE-ID / sample <sale>',
    customerIdCardText: 'CUSTOMER-ID & sample',
    coverRemark: 'First line\nSecond line <script>alert(1)</script>',
  })
  const summary = html.match(/<div class="commission-payment-summary">([\s\S]*?)<div class="commission-signatures">/)[1]
  assert.match(summary, /ใช้บัตรประชาชน SALE-ID \/ sample &lt;sale&gt;/)
  assert.match(summary, /ใช้บัตรประชาชน CUSTOMER-ID &amp; sample/)
  assert.match(summary, /หมายเหตุ : First line\nSecond line &lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  assert.doesNotMatch(html, /<script>/)
})

test('legacy requests keep blank optional cover fields', () => {
  for (const cover of [{}, { saleIdCardText: null, customerIdCardText: null, coverRemark: null }]) {
    const html = render('DRAFT', [], [], cover)
    assert.equal((html.match(/ใช้บัตรประชาชน <\/div>/g) || []).length, 2)
    assert.match(html, /หมายเหตุ : <\/div>/)
    assert.doesNotMatch(html, /undefined|null/)
  }
})

test('cover signatures use the current submission and final approval only', () => {
  const logs = [
    log('submit', 0, 'sale', 'SaleOld', '2026-12-01T01:00:00Z'),
    log('approve', 1, 'manager', 'ManagerOld', '2026-12-01T02:00:00Z'),
    log('submit', 0, 'sale', 'SaleCurrent', '2026-12-02T01:00:00Z'),
    log('approve', 1, 'manager', 'ManagerCurrent', '2026-12-02T02:00:00Z'),
  ]
  const pending = render('IN_REVIEW', logs)
  assert.match(pending, /SaleCurrent/)
  assert.doesNotMatch(pending, /SaleOld|ManagerOld|ManagerCurrent/)
  const approved = render('APPROVED', [...logs, log('approve', 2, 'director', 'DirectorSigned', '2026-12-02T03:00:00Z')])
  assert.match(approved, /DirectorSigned/)
  assert.match(approved, /director User/)
  assert.doesNotMatch(approved, /ManagerCurrent/)
})

test('cover does not sign for a sale when an admin submits on their behalf', () => {
  const html = render('IN_REVIEW', [log('submit', 0, 'admin', 'AdminSigned', '2026-12-01T01:00:00Z')])
  assert.doesNotMatch(html, /AdminSigned/)
  assert.match(html, /sale User/)
})

test('cover pads to ten work rows without hiding additional works', () => {
  for (const count of [2, 10, 12]) {
    const details = Array.from({ length: count }, (_, index) => ({
      id: `detail-${index}`,
      workNo: `WO-${index + 1}`,
      commissionAmount: 100,
    }))
    const html = render('DRAFT', [], details)
    const coverBody = html.match(/<table class="commission-cover-table">[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/)[1]
    assert.equal((coverBody.match(/<tr\b/g) || []).length, Math.max(10, count) + 1)
    assert.equal((coverBody.match(/aria-hidden="true"/g) || []).length, Math.max(0, 10 - count))
    for (const detail of details) assert.ok(coverBody.includes(`>${detail.workNo}</td>`))
  }
})
