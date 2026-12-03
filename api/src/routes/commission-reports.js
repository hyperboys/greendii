const router = require('express').Router();
const prisma = require('../lib/prisma');
const { authenticate } = require('../middleware/auth');
const { money, roundMoney } = require('../lib/commission');

router.use(authenticate);

router.get('/summary', async (req, res, next) => {
  try {
    const where = {};
    if (req.query.saleId) where.saleUserId = String(req.query.saleId);
    if (req.query.month) {
      const match = /^(\d{4})-(\d{2})$/.exec(String(req.query.month));
      if (!match) return res.status(400).json({ message: 'รูปแบบ month ต้องเป็น YYYY-MM' });
      const from = new Date(`${match[1]}-${match[2]}-01T00:00:00.000Z`);
      const nextMonth = new Date(from);
      nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
      where.requestDate = { gte: from, lt: nextMonth };
    }
    if (!['admin', 'director', 'sale_mgr', 'admin_mgr'].includes(req.user.role)) {
      where.saleUserId = req.user.id;
    }
    const requests = await prisma.commissionRequest.findMany({
      where,
      include: { saleUser: { select: { id: true, fullName: true } } },
      orderBy: { requestDate: 'desc' },
    });
    const totalAmount = roundMoney(requests.reduce((sum, request) => sum.plus(money(request.totalCommissionAmount)), money(0)));
    const paidAmount = roundMoney(requests.filter(request => request.status === 'PAID')
      .reduce((sum, request) => sum.plus(money(request.totalCommissionAmount)), money(0)));
    const byStatus = {};
    const bySale = {};
    const byMonth = {};
    for (const request of requests) {
      byStatus[request.status] = (byStatus[request.status] || 0) + 1;
      const saleName = request.saleUser?.fullName || request.saleUserId;
      bySale[saleName] = roundMoney(money(bySale[saleName] || 0).plus(money(request.totalCommissionAmount)));
      const month = new Date(request.requestDate).toISOString().slice(0, 7);
      byMonth[month] = roundMoney(money(byMonth[month] || 0).plus(money(request.totalCommissionAmount)));
    }
    res.json({ totalRequests: requests.length, totalAmount, paidAmount, byStatus, bySale, byMonth });
  } catch (error) { next(error); }
});

router.get('/export.csv', async (req, res, next) => {
  try {
    const where = {};
    if (req.query.saleId) where.saleUserId = String(req.query.saleId);
    if (req.query.month) {
      const match = /^(\d{4})-(\d{2})$/.exec(String(req.query.month));
      if (!match) return res.status(400).json({ message: 'รูปแบบ month ต้องเป็น YYYY-MM' });
      const from = new Date(`${match[1]}-${match[2]}-01T00:00:00.000Z`);
      const nextMonth = new Date(from);
      nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
      where.requestDate = { gte: from, lt: nextMonth };
    }
    if (!['admin', 'director', 'sale_mgr', 'admin_mgr'].includes(req.user.role)) {
      where.saleUserId = req.user.id;
    }
    const requests = await prisma.commissionRequest.findMany({
      where,
      include: { saleUser: { select: { fullName: true } } },
      orderBy: { requestDate: 'desc' },
    });
    const escape = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Request No', 'Request Date', 'Sale', 'Status', 'Total Commission', 'Paid At'].map(escape).join(','),
      ...requests.map(request => [
        request.requestNo,
        new Date(request.requestDate).toISOString().slice(0, 10),
        request.saleUser?.fullName || '',
        request.status,
        request.totalCommissionAmount.toFixed(2),
        request.paidAt ? new Date(request.paidAt).toISOString().slice(0, 10) : '',
      ].map(escape).join(',')),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="commission-report.csv"');
    res.send(`\ufeff${lines.join('\n')}`);
  } catch (error) { next(error); }
});

module.exports = router;
