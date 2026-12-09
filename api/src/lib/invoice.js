const { deliveryOrderData, lockDeliveryOrder, invalid, text } = require('./deliveryOrder');
const { CUSTOMER_INCLUDE, invoiceCustomerDefaults } = require('./accountCustomers');
const { arEditable } = require('./arApproval');

const INVOICE_INCLUDE = {
  customer: { select: { id: true, code: true, name: true } },
  provisionalDeliveryOrder: { select: { id: true, soNo: true } },
  reissuedFrom: { select: { id: true, ivNo: true } },
  reissuedAs: { select: { id: true, ivNo: true, status: true } },
  workOrder: { select: { id: true, woNo: true, project: true } },
  items: { orderBy: { seq: 'asc' } },
};

async function lockInvoice(tx, id) {
  if (typeof id !== 'string' || !id.trim()) invalid('กรุณาระบุ Invoice');
  await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id} FOR UPDATE`;
  const doc = await tx.invoice.findUnique({ where: { id }, include: INVOICE_INCLUDE });
  if (!doc) invalid('ไม่พบ Invoice', 404);
  return doc;
}

function assertPostedInvoice(doc) {
  if (doc.status === 'cancelled' || (doc.lifecycleVersion === 1 && doc.status !== 'approved')) {
    invalid('Invoice ยังไม่ยืนยันหรือยกเลิกแล้ว ไม่สามารถวางบิล/รับชำระ/ลดหนี้ได้', 409);
  }
}

function invoiceEditable(doc) {
  return doc.lifecycleVersion === 1 && (arEditable(doc) || doc.status === 'approved');
}

async function hasInvoiceDependents(tx, id) {
  const [bi, rv, cn] = await Promise.all([
    tx.billingNoteInvoice.count({ where: { invoiceId: id, billingNote: { status: { not: 'cancelled' } } } }),
    tx.receiptAllocation.count({ where: { invoiceId: id, receiptVoucher: { status: { not: 'cancelled' } } } }),
    tx.creditNote.count({ where: { invoiceId: id, status: { not: 'cancelled' } } }),
  ]);
  return Boolean(bi || rv || cn);
}

async function assertNoInvoiceDependents(tx, id) {
  if (await hasInvoiceDependents(tx, id)) invalid('มี BI/RV/CN ที่ยังไม่ยกเลิกอ้างอิง ไม่สามารถดำเนินการได้', 409);
}

function assertInvoiceVersion(doc, updatedAt) {
  if (doc.lifecycleVersion !== 1) invalid('เอกสารเดิมเป็น Legacy กรุณาตรวจยอด/สถานะก่อนย้ายเข้าวงจรใหม่', 409);
  if (!updatedAt || new Date(updatedAt).getTime() !== new Date(doc.updatedAt).getTime()) {
    invalid('ข้อมูลถูกแก้ไขแล้ว กรุณาโหลดเอกสารใหม่', 409);
  }
}

async function invoiceData(tx, body, previous = null) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) invalid('ข้อมูล Invoice ไม่ถูกต้อง');
  const sourceId = text(body.provisionalDeliveryOrderId, 'SO');
  const sourceIds = [...new Set([sourceId, previous?.provisionalDeliveryOrderId].filter(Boolean))].sort();
  const sources = new Map();
  for (const id of sourceIds) sources.set(id, await lockDeliveryOrder(tx, id));
  let input = body;
  if (sourceId) {
    const source = sources.get(sourceId);
    if (source.status === 'cancelled') invalid('SO ถูกยกเลิกแล้ว', 409);
    if (await tx.invoice.count({ where: {
      provisionalDeliveryOrderId: sourceId, status: { not: 'cancelled' }, ...(previous ? { id: { not: previous.id } } : {}),
    } })) invalid('SO นี้มี Invoice ที่ยังไม่ยกเลิกแล้ว', 409);
    // SO values are defaults; Invoice edits are validated and totals recomputed below.
    input = {
      customerBranchId: null, customerBranch: source.customerBranch,
      shippingAddress: source.shippingAddress, workOrderId: source.workOrderId,
      creditTerm: source.creditTerm, vatConfig: source.vatConfig, discount: source.discount,
      items: source.items.map(item => ({ ...item, unitPrice: String(item.unitPrice), discount: String(item.discount) })),
      ...body,
    };
  }
  const customer = await tx.accountCustomer.findUnique({ where: { id: input.customerId }, include: CUSTOMER_INCLUDE });
  const selectedBranch = customer?.branches?.find(branch => branch.id === input.customerBranchId)
    || customer?.branches?.find(branch => branch.name === input.customerBranch || branch.code === input.customerBranch);
  const defaults = invoiceCustomerDefaults(customer, {
    ...input, customerBranch: undefined,
    customerBranchId: input.customerBranchId || selectedBranch?.id,
  });
  const customerBranch = selectedBranch ? defaults.customerBranch : input.customerBranch || defaults.customerBranch;
  const sameCustomer = previous?.customerId === input.customerId;
  const saleId = body.responsibleSaleId === undefined
    ? (sameCustomer ? previous.responsibleSaleId ?? null : defaults.responsibleSaleId)
    : text(body.responsibleSaleId, 'เซลผู้รับผิดชอบ');
  let saleName = null;
  if (sameCustomer && saleId === (previous.responsibleSaleId ?? null)) {
    saleName = previous.responsibleSaleName ?? null;
  } else if (saleId) {
    const sale = [customer.responsibleSale, ...(customer.secondarySales || []).map(item => item.sale)]
      .find(item => item?.id === saleId && item.active);
    if (!sale) invalid('กรุณาเลือกเซลที่เปิดใช้งานและเป็นผู้ดูแลของลูกค้าที่เลือก');
    saleName = sale.name;
  }
  const data = await deliveryOrderData(tx, { ...defaults, ...input, customerBranch, docDate: body.ivDate,
    items: Array.isArray(input.items) ? input.items.map(item => ({ ...item, discount: item?.discount ?? item?.lineDiscount ?? 0 })) : input.items });
  const dueDate = new Date(data.docDate);
  dueDate.setUTCDate(dueDate.getUTCDate() + data.creditTerm);
  if (Number.isNaN(dueDate.getTime()) || dueDate.getUTCFullYear() > 9999) invalid('วันครบกำหนดเกินช่วงวันที่ที่รองรับ');
  return {
    ivDate: data.docDate, customerId: data.customerId, customerBranch: data.customerBranch,
    customerName: previous?.customerId === data.customerId ? previous.customerName : customer.name,
    customerCode: previous?.customerId === data.customerId ? previous.customerCode : customer.code,
    taxId: text(defaults.taxId, 'เลขผู้เสียภาษี'),
    address: text(defaults.address, 'ที่อยู่ออกบิล'),
    responsibleSaleId: saleId, responsibleSaleName: saleName,
    shippingAddress: data.shippingAddress, creditTerm: data.creditTerm, dueDate, vatConfig: data.vatConfig,
    workOrderId: data.workOrderId, provisionalDeliveryOrderId: sourceId,
    customerPoNo: text(body.customerPoNo, 'เลข PO ลูกค้า'), remark: data.remark,
    subTotal: data.subTotal, discount: data.discount, vat: data.vat, netAmount: data.netAmount,
    items: data.items.map(({ discount, ...item }) => ({ ...item, lineDiscount: discount, vat: 0 })),
  };
}

module.exports = { INVOICE_INCLUDE, lockInvoice, assertPostedInvoice, invoiceEditable, hasInvoiceDependents, assertNoInvoiceDependents, assertInvoiceVersion, invoiceData };
