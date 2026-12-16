const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), test = require('node:test');
const vm = require('node:vm'), ts = require('typescript'), React = require('react'), { renderToStaticMarkup } = require('react-dom/server');
function load(parts, imports = {}) {
  Object.assign(imports, require("./helpers/document-ui-mocks.cjs"));
  imports["@/components/manual-submit-form"] = { ManualSubmitForm: "form" };
  imports['@/components/accounting-approval-panel'] = { AccountingApprovalPanel: () => null };
  imports['@/lib/accounting-approval'] = { hasApprovedActors: () => false, ...(imports['@/lib/accounting-approval'] || {}) };
  imports['./accounting-approval-signatures'] = { AccountingApprovalSignatures: () => null };
  const filename = path.join(__dirname, '..', 'src', ...parts);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, URLSearchParams,
    require: name => Object.hasOwn(imports, name) ? imports[name] : require(name) }, { filename });
  return module.exports;
}
const calls = [], csv = [];
const dates = load(['lib', 'accounting-date.ts']);
const lib = load(['lib', 'goods-receipt.ts'], { '@/lib/api': { apiFetch: (...args) => { calls.push(args); return Promise.resolve(); } },
  './api': { apiFetch: (...args) => { calls.push(args); return Promise.resolve(); } },
  './master-data': { exportMasterCsv: (...args) => csv.push(args) }, './accounting-date': dates });
const plain = value => JSON.parse(JSON.stringify(value));
test('GR routes list dispatch and strict new/view/edit URL shape', () => {
  const Component = () => null;
  const Page = load(['app', 'ap', 'vouchers', 'gr', '[...record]', 'page.tsx'], {
    'next/navigation': { notFound() { throw Error('Not found'); } }, '@/components/goods-receipts': { GoodsReceipts: Component }, '@/components/supplier-bills': { SupplierBills: () => null },
  }).default;
  assert.equal(Page({ params: { record: ['new'] } }).props.mode, 'new');
  assert.equal(Page({ params: { record: ['gr', 'edit'] } }).props.recordId, 'gr');
  for (const record of [['new', 'edit'], ['gr', 'delete'], ['gr', 'edit', 'extra']]) assert.throws(() => Page({ params: { record } }), /Not found/);
  const List = load(['app', 'ap', 'vouchers', 'page.tsx'], {
    'next/navigation': {},
    '@/components/goods-receipts': { GoodsReceipts: Component }, '@/components/supplier-bills': { SupplierBills: () => null }, '@/components/purchase-orders': {}, '@/components/contractor-payments': {},
    '@/components/payment-vouchers': {}, '@/components/cheque-payments': {},
  }).default;
  assert.equal(List({ searchParams: { tab: 'gr' } }).type, Component);
});
test('GR typed hydration independent permissions self-approval legacy and revision API', async () => {
  const doc = { id: 'gr', status: 'pending', lifecycleVersion: 1, createdById: 'maker', updatedAt: 'revision',
    receiptDate: '2026-10-26T00:00:00Z', poId: 'po', warehouseId: null, items: [{ poLineId: 'line', productId: 'p', currentReceiptQty: '0.125' }] };
  assert.equal(lib.receiptForm(doc).items[0].currentReceiptQty, '0.125');
  assert.equal(lib.receiptForm(doc).warehouseId, '');
  const can = { create: false, approve: true, cancel: false };
  assert.deepEqual(plain(lib.availableReceiptActions(doc, can, 'reviewer')), ['approve', 'return', 'reject']);
  assert.deepEqual(plain(lib.availableReceiptActions(doc, can, 'maker')), ['return', 'reject']);
  assert.deepEqual(plain(lib.availableReceiptActions({ ...doc, lifecycleVersion: 0 }, can, 'reviewer')), []);
  await lib.GoodsReceiptsApi.action(doc, 'cancel', 'Reason', '2026-10-27');
  assert.deepEqual(JSON.parse(calls.at(-1)[1].body), { updatedAt: 'revision', reason: 'Reason', cancellationDate: '2026-10-27' });
  await lib.GoodsReceiptsApi.all({ q: 'PO', status: 'approved' });
  assert.equal(calls.at(-1)[0], '/api/ap/goods-receipts?q=PO&status=approved');
});
test('GR full pages hide forms from viewers and have evidence source and posting guards wired', () => {
  const { GoodsReceipts } = load(['components', 'goods-receipts.tsx'], {
    'next/link': { default: () => null }, 'next/navigation': { useRouter: () => ({}) }, '@/lib/api': {},
    '@/lib/auth': {}, '@/lib/accounting-access': { canUseAccounting: () => false },
    '@/components/accounting-access-provider': { useAccountingAccess: () => ({}) }, '@/components/searchable-select': {},
    '@/components/date-input': {}, '@/lib/accounting-date': dates, '@/lib/goods-receipt': lib, '@/components/goods-receipt-document': {},
  });
  const html = renderToStaticMarkup(React.createElement(GoodsReceipts, { mode: 'new' }));
  assert.match(html, /ไม่มีสิทธิ์สร้าง\/แก้ GR/); assert.doesNotMatch(html, /<form/);
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'components', 'goods-receipts.tsx'), 'utf8');
  assert.match(source, /api\.all\(\{ q: query.q, status: query.status \}\)/);
  assert.match(source, /!lineUnit \|\| product\.unit\?\.trim\(\) === lineUnit/);
});
  test('GR enters quantities without a checkbox, saves only filled lines, and retries attachments without creating another receipt', async () => {
    const source = { id: 'po', poNo: 'PO-1', supplier: { name: 'Supplier' }, lines: [
      { id: 'line', seq: 0, desc: 'Screw', unit: 'Pcs', orderedQty: 2.125, previouslyReceivedQty: 0, pendingQty: 0, remainingQty: 2.125 },
      { id: 'service', seq: 1, desc: 'Installation', unit: 'Job', productId: 'installation', orderedQty: 0.75, previouslyReceivedQty: 0, pendingQty: 0, remainingQty: 0.75 },
      { id: 'finished', seq: 2, desc: 'Finished', unit: 'Pcs', orderedQty: 2, previouslyReceivedQty: 2, pendingQty: 0, remainingQty: 0 },
    ] };
    const form = { ...lib.newReceipt(), poId: 'po' };
    const saved = { ...form, id: 'gr', grNo: 'GR-1', updatedAt: 'revision' };
    const states = [], operations = [], selected = { name: 'receipt.pdf' };
    let cursor = 0, failUpload = true;
    const { GoodsReceipts } = load(['components', 'goods-receipts.tsx'], {
      react: { ...React, useEffect() {}, useRef: value => ({ current: value }), useState(initial) {
        const index = cursor++;
        if (!(index in states)) states[index] = index === 1 ? form : index === 9 ? source : index === 15 ? false
          : typeof initial === 'function' ? initial() : initial;
        return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
      } },
      'next/link': { default: 'a' }, 'next/navigation': { useRouter: () => ({ push: url => operations.push(['navigate', url]) }) },
      '@/lib/api': { prefetchApiReads() {} }, '@/lib/auth': {}, '@/lib/accounting-access': { canUseAccounting: () => true },
      '@/components/accounting-access-provider': { useAccountingAccess: () => ({}) },
      '@/components/searchable-select': { SearchableSelect: 'selector' }, '@/components/date-input': { DateInput: 'date' },
      '@/lib/accounting-date': dates, '@/lib/goods-receipt': { ...lib, GoodsReceiptsApi: {
        create: async input => { operations.push(['create', plain(input.items), input.receiverId]); return saved; },
        upload: async (doc, files) => { operations.push(['upload', doc.id, files[0].name]); if (failUpload) throw Error('Upload failed'); },
        lookups: async () => ({ products: [
          { id: 'product', name: 'Screw', code: 'P1', unit: 'Pcs', productType: 'stored' },
          { id: 'installation', name: 'Installation', code: 'S1', unit: 'Job', productType: 'service' },
        ], warehouses: [] }),
      } },
    });
    const elements = node => React.isValidElement(node) ? [node, ...React.Children.toArray(node.props.children).flatMap(elements)] : [];
    const render = () => { cursor = 0; return elements(GoodsReceipts({ mode: 'new' })); };
    const quantities = nodes => nodes.filter(node => node.type === 'input' && node.props.type === 'number').map(node => node.props);
    const productSelectors = nodes => nodes.filter(node => node.type === 'selector' && node.props.label === 'สินค้า / บริการ');
    const steppers = (nodes, label) => nodes.filter(node => node.type === 'button' && node.props['aria-label'] === label).map(node => node.props);
    const increases = nodes => steppers(nodes, 'เพิ่มจำนวนรับทีละ 1');
    const decreases = nodes => steppers(nodes, 'ลดจำนวนรับทีละ 1');
    let nodes = render();
    assert.ok(!nodes.some(node => node.type === 'input' && node.props.type === 'checkbox'));
    nodes.find(node => node.type === 'selector' && node.props.label === 'ผู้รับ / ตรวจรับ').props.onChange('receiver-account');
    assert.deepEqual(quantities(nodes).map(input => [input.value, input.disabled]), [['', false], ['', false], ['', true]]);
    assert.ok(!productSelectors(nodes).length);
    assert.equal(nodes.find(node => node.type === 'button' && node.props.children === 'บันทึก GR').props.disabled, true);
    assert.deepEqual(increases(nodes).map(button => button.disabled), [false, true, true]);
    increases(nodes)[0].onClick();
    nodes = render();
    assert.equal(quantities(nodes)[0].value, '1');
    decreases(nodes)[0].onClick();
    nodes = render();
    assert.equal(quantities(nodes)[0].value, '');
    quantities(nodes)[0].onChange({ target: { value: '1.125' } });
    nodes = render();
    increases(nodes)[0].onClick();
    nodes = render();
    assert.equal(quantities(nodes)[0].value, '2.125');
    assert.equal(increases(nodes)[0].disabled, true);
    let defaultPrevented = false;
    quantities(nodes)[0].onKeyDown({ key: 'ArrowDown', nativeEvent: {}, currentTarget: { validity: { badInput: false } },
      preventDefault() { defaultPrevented = true; } });
    nodes = render();
    assert.equal(defaultPrevented, true);
    assert.equal(quantities(nodes)[0].value, '1.125');
    assert.ok(nodes.some(node => node.props.role === 'alert' && node.props.children.includes(' · ')));
    assert.ok(nodes.some(node => node.props.href === '/master?tab=products' && node.props.target === '_blank'));
    await nodes.find(node => node.type === 'button' && node.props.children === 'โหลดรายการสินค้าใหม่').props.onClick();
    await new Promise(resolve => setImmediate(resolve));
    nodes = render();
    assert.equal(productSelectors(nodes)[0].props.options[0].value, 'product');
    productSelectors(nodes)[0].props.onChange('product');
    quantities(nodes)[1].onChange({ target: { value: '0.75' } });
    nodes = render();
    assert.equal(productSelectors(nodes)[1].props.value, 'installation');
    quantities(nodes)[1].onChange({ target: { value: '' } });
    nodes = render();
    assert.equal(productSelectors(nodes).length, 1);
    nodes.find(node => node.props['aria-label'] === 'เอกสารแนบ GR').props.onChange({ target: { files: [selected] } });
    nodes = render();
    nodes.find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
    nodes = render();
    assert.ok(nodes.some(node => node.props.role === 'alert' && /บันทึก GR GR-1 แล้ว แต่แนบเอกสารไม่สำเร็จ/.test(node.props.children)));
    assert.ok(nodes.some(node => node.type === 'fieldset' && node.props.disabled));
    assert.ok(nodes.some(node => node.props.href === '/ap/vouchers/gr/gr'));
    assert.equal(operations.filter(item => item[0] === 'navigate').length, 0);
    failUpload = false;
    nodes.find(node => node.type === 'form').props.onSubmit({ preventDefault() {} });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(operations.filter(item => item[0] === 'create'), [['create', [
      { poLineId: 'line', productId: 'product', currentReceiptQty: '1.125', unitCost: '', costEvidence: '' },
    ], 'receiver-account']]);
    assert.equal(operations.filter(item => item[0] === 'upload').length, 2);
    assert.deepEqual(operations.at(-1), ['navigate', '/ap/vouchers/gr/gr']);
  });
test('GR quick-creates a missing product with the PO line unit and selects it', async () => {
  const source = { id: 'po', poNo: 'PO-1', supplier: { name: 'Supplier' }, lines: [
    { id: 'line', seq: 0, desc: 'Cleaning', unit: 'งาน', productId: null, orderedQty: 1, previouslyReceivedQty: 0, pendingQty: 0, remainingQty: 1 },
  ] };
  const form = { ...lib.newReceipt(), poId: 'po', items: [{ poLineId: 'line', productId: '', currentReceiptQty: '1' }] };
  const states = [], created = [];
  let cursor = 0, allowCreate = true;
  const { GoodsReceipts } = load(['components', 'goods-receipts.tsx'], {
    react: { ...React, useEffect() {}, useRef: value => ({ current: value }), useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = index === 1 ? form : index === 9 ? source : index === 15 ? false
        : typeof initial === 'function' ? initial() : initial;
      return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
    } },
    'next/link': { default: 'a' }, 'next/navigation': { useRouter: () => ({}) },
    '@/lib/api': { prefetchApiReads() {} }, '@/lib/auth': {},
    '@/lib/accounting-access': { canUseAccounting: (_access, module, action) => module === 'ap' && (action !== 'create' || allowCreate) },
    '@/components/accounting-access-provider': { useAccountingAccess: () => ({}) },
    '@/components/searchable-select': { SearchableSelect: 'selector' }, '@/components/date-input': { DateInput: 'date' },
    '@/lib/accounting-date': dates, '@/lib/goods-receipt': { ...lib, GoodsReceiptsApi: {
      createProduct: async input => { created.push(input); return { id: 'new-product', code: input.code, name: input.name, unit: 'งาน', productType: input.productType }; },
    } },
  });
  const elements = node => React.isValidElement(node) ? [node, ...React.Children.toArray(node.props.children).flatMap(elements)] : [];
  const text = node => [].concat(node.props.children).join('');
  const render = () => { cursor = 0; return elements(GoodsReceipts({ mode: 'new' })); };
  allowCreate = false;
  assert.ok(!render().some(node => node.type === 'button' && /เพิ่มสินค้า \/ บริการใหม่/.test(text(node))));
  allowCreate = true;
  render().find(node => node.type === 'button' && /เพิ่มสินค้า \/ บริการใหม่/.test(text(node))).props.onClick();
  let nodes = render();
  const panel = nodes.find(node => node.props['aria-label'] === 'เพิ่มสินค้า / บริการใหม่');
  assert.ok(panel);
  elements(panel).find(node => node.type === 'input' && node.props.maxLength === 100).props.onChange({ target: { value: 'SV-01' } });
  nodes = render();
  await nodes.find(node => node.type === 'button' && node.props.children === 'บันทึกและเลือก').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(plain(created), [{ poId: 'po', poLineId: 'line', code: 'SV-01', name: 'Cleaning', productType: 'service' }]);
  nodes = render();
  const selector = nodes.find(node => node.type === 'selector' && node.props.label === 'สินค้า / บริการ');
  assert.equal(selector.props.value, 'new-product');
  assert.equal(selector.props.options[0].value, 'new-product');
  assert.ok(!nodes.some(node => node.props['aria-label'] === 'เพิ่มสินค้า / บริการใหม่'));
  assert.ok(!nodes.some(node => node.type === 'input' && node.props.inputMode === 'decimal'));
  states[9] = { ...source, lines: [{ ...source.lines[0], unit: '' }] };
  states[13] = [{ id: 'box', code: 'B', name: 'Box item', unit: 'Box', productType: 'stored' }, { id: 'blank', code: 'N', name: 'No unit', unit: null, productType: 'service' }];
  nodes = render();
  assert.deepEqual(nodes.find(node => node.type === 'selector' && node.props.label === 'สินค้า / บริการ').props.options.map(option => option.value), ['box']);
  nodes.find(node => node.type === 'button' && /เพิ่มสินค้า \/ บริการใหม่/.test(text(node))).props.onClick();
  nodes = render();
  const unitInput = nodes.find(node => node.type === 'input' && node.props.list === 'gr-unit-options');
  assert.ok(unitInput);
  assert.equal(nodes.find(node => node.type === 'button' && node.props.children === 'บันทึกและเลือก').props.disabled, true);
});
test('GR A4 pages retain every line snapshot and clear signatures; CSV uses protected shared serializer', () => {
  const { GoodsReceiptDocument } = load(['components', 'goods-receipt-document.tsx'], {
    '@/lib/accounting-date': dates, '@/lib/goods-receipt': lib,
  });
  const doc = { id: 'gr', grNo: 'GR26100001', poNo: 'PO2610001', receiptDate: '2026-10-26', status: 'approved', sender: 'Old sender', receiver: 'Saved receiver',
    supplierSnapshot: { name: 'Saved supplier' }, warehouseSnapshot: { name: 'Main' },
    items: Array.from({ length: 17 }, (_, seq) => ({ id: `line-${seq}`, seq, desc: `ITEM-${seq}-END`, unit: 'Pcs',
      productSnapshot: { code: 'MAT', name: 'Material', productType: 'stored' }, orderedQty: 10, previouslyReceivedQty: 0, pendingQty: 0, currentReceiptQty: 6, remainingQty: 4 })) };
  const html = renderToStaticMarkup(React.createElement(GoodsReceiptDocument, { document: doc, company: { companyName: 'Company' } }));
  assert.equal((html.match(/class="gr-paper"/g) || []).length, 3);
  for (let i = 0; i < 17; i++) assert.equal(html.split(`ITEM-${i}-END`).length - 1, 1);
  assert.match(html, /ลงชื่อ __________________/); assert.match(html, /Saved supplier/);
  assert.match(html, /Saved receiver/); assert.doesNotMatch(html, /Old sender|ผู้ส่ง/);
  lib.exportReceipts([doc]); assert.equal(csv[0][1][0].GR, 'GR26100001');
  const csvLib = load(['lib', 'master-data.ts']);
  assert.match(csvLib.masterCsv([{ name: '=FORMULA' }]), /'=FORMULA/);
});
