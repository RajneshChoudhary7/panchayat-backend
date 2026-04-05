// ─────────────────────────────────────────────────────────────
// dashboard.routes.js
// ─────────────────────────────────────────────────────────────
const express = require('express');
const dashRouter = express.Router();
const { PrismaClient } = require('@prisma/client');
const { authenticate, isOfficial } = require('../middleware/auth.middleware');
const prisma = new PrismaClient();

// GET /dashboard ─ Complete stats for admin panel
dashRouter.get('/', authenticate, isOfficial, async (req, res) => {
  const pid = req.panchayatId;
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  const [
    totalNagrik,
    totalComplaints,
    pendingComplaints,
    resolvedComplaints,
    emergencyComplaints,
    newThisMonth,
    totalDocuments,
    totalChatLogs,
    recentComplaints,
    complaintsByCategory,
    pendingTax,
  ] = await Promise.all([
    prisma.user.count({ where: { panchayatId: pid, role: 'NAGRIK' } }),
    prisma.complaint.count({ where: { panchayatId: pid } }),
    prisma.complaint.count({ where: { panchayatId: pid, status: 'PENDING' } }),
    prisma.complaint.count({ where: { panchayatId: pid, status: 'RESOLVED' } }),
    prisma.complaint.count({ where: { panchayatId: pid, priority: 4 } }),
    prisma.complaint.count({ where: { panchayatId: pid, createdAt: { gte: startOfMonth } } }),
    prisma.document.count({ where: { panchayatId: pid, isActive: true } }),
    prisma.chatLog.count({ where: { panchayatId: pid, createdAt: { gte: startOfMonth } } }),
    prisma.complaint.findMany({
      where: { panchayatId: pid },
      include: { submitter: { select: { name: true } }, ward: { select: { wardNumber: true } } },
      orderBy: { createdAt: 'desc' },
      take: 5,
    }),
    prisma.complaint.groupBy({
      by: ['category'],
      where: { panchayatId: pid },
      _count: { category: true },
    }),
    prisma.tax.aggregate({
      where: { panchayatId: pid, status: 'PENDING' },
      _sum: { amount: true },
    }),
  ]);

  const resolutionRate = totalComplaints > 0
    ? Math.round((resolvedComplaints / totalComplaints) * 100)
    : 0;

  res.json({
    stats: {
      totalNagrik,
      totalComplaints,
      pendingComplaints,
      resolvedComplaints,
      emergencyComplaints,
      newThisMonth,
      resolutionRate,
      activeDocuments: totalDocuments,
      aiChatsThisMonth: totalChatLogs,
      pendingTaxAmount: pendingTax._sum.amount || 0,
    },
    recentComplaints,
    complaintsByCategory,
  });
});

module.exports = dashRouter;


// ─────────────────────────────────────────────────────────────
// notice.routes.js
// ─────────────────────────────────────────────────────────────
const noticeRouter = express.Router();
const { body } = require('express-validator');

// GET /notices ─ Public notices list
noticeRouter.get('/', async (req, res) => {
  const { panchayatId, type } = req.query;
  if (!panchayatId) return res.status(400).json({ error: 'panchayatId required' });

  const notices = await prisma.notice.findMany({
    where: {
      panchayatId,
      ...(type && { type }),
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    orderBy: { publishedAt: 'desc' },
    take: 20,
  });

  res.json({ data: notices });
});

// POST /notices ─ Create notice (officials only)
noticeRouter.post('/', authenticate, isOfficial,
  [body('title').notEmpty(), body('content').notEmpty()],
  async (req, res) => {
    const { title, titleHindi, content, contentHindi, type, expiresAt } = req.body;
    const notice = await prisma.notice.create({
      data: {
        panchayatId: req.panchayatId,
        title, titleHindi, content, contentHindi,
        type: type || 'GENERAL',
        expiresAt: expiresAt ? new Date(expiresAt) : null,
      },
    });
    res.status(201).json(notice);
  }
);

module.exports.noticeRouter = noticeRouter;


// ─────────────────────────────────────────────────────────────
// tax.routes.js
// ─────────────────────────────────────────────────────────────
const taxRouter = express.Router();

// GET /tax/my ─ Nagrik's tax dues
taxRouter.get('/my', authenticate, async (req, res) => {
  const taxes = await prisma.tax.findMany({
    where: { userId: req.user.id, panchayatId: req.panchayatId },
    orderBy: { year: 'desc' },
  });

  const totalDue = taxes
    .filter(t => t.status === 'PENDING' || t.status === 'OVERDUE')
    .reduce((sum, t) => sum + t.amount + t.penalty, 0);

  res.json({ taxes, totalDue });
});

// POST /tax/:id/pay ─ Record payment (PayGov/UPI callback)
taxRouter.post('/:id/pay', authenticate, async (req, res) => {
  const { paymentRef, amount } = req.body;

  const tax = await prisma.tax.findFirst({
    where: { id: req.params.id, userId: req.user.id },
  });

  if (!tax) return res.status(404).json({ error: 'Tax record not found' });

  const updated = await prisma.tax.update({
    where: { id: req.params.id },
    data: {
      status: 'PAID',
      paidAt: new Date(),
      paymentRef,
    },
  });

  res.json({ success: true, tax: updated, message: 'Payment recorded. Receipt will be sent via SMS.' });
});

module.exports.taxRouter = taxRouter;


// ─────────────────────────────────────────────────────────────
// scheme.routes.js
// ─────────────────────────────────────────────────────────────
const schemeRouter = express.Router();

// GET /schemes ─ List active schemes
schemeRouter.get('/', async (req, res) => {
  const { panchayatId, category } = req.query;
  if (!panchayatId) return res.status(400).json({ error: 'panchayatId required' });

  const schemes = await prisma.scheme.findMany({
    where: { panchayatId, isActive: true, ...(category && { category }) },
    orderBy: { createdAt: 'desc' },
  });

  res.json({ data: schemes });
});

// POST /schemes/:id/apply ─ Apply for a scheme
schemeRouter.post('/:id/apply', authenticate, async (req, res) => {
  const { formData, documents } = req.body;

  // Check not already applied
  const existing = await prisma.schemeApplication.findFirst({
    where: {
      schemeId: req.params.id,
      userId: req.user.id,
      status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED'] },
    },
  });

  if (existing) return res.status(400).json({ error: 'Application already submitted for this scheme' });

  const application = await prisma.schemeApplication.create({
    data: {
      schemeId: req.params.id,
      userId: req.user.id,
      panchayatId: req.panchayatId,
      formData: formData || {},
      documents: documents || [],
    },
  });

  res.status(201).json({ success: true, application });
});

// GET /schemes/my-applications ─ Nagrik's applications
schemeRouter.get('/my-applications', authenticate, async (req, res) => {
  const applications = await prisma.schemeApplication.findMany({
    where: { userId: req.user.id, panchayatId: req.panchayatId },
    include: { scheme: { select: { name: true, nameHindi: true, category: true } } },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ data: applications });
});

module.exports.schemeRouter = schemeRouter;


// ─────────────────────────────────────────────────────────────
// budget.routes.js
// ─────────────────────────────────────────────────────────────
const budgetRouter = express.Router();

// GET /budget ─ Public budget transparency
budgetRouter.get('/', async (req, res) => {
  const { panchayatId, year } = req.query;
  if (!panchayatId) return res.status(400).json({ error: 'panchayatId required' });

  const budgets = await prisma.budget.findMany({
    where: { panchayatId, ...(year && { year: parseInt(year) }) },
    orderBy: [{ year: 'desc' }, { quarter: 'asc' }],
  });

  // Compute totals
  const summary = budgets.reduce((acc, b) => {
    acc.totalIncome += b.taxIncome + b.grantCentral + b.grantState + b.otherIncome;
    acc.totalExpense += b.salaries + b.infrastructure + b.schemes + b.maintenance + b.otherExpense;
    return acc;
  }, { totalIncome: 0, totalExpense: 0 });

  res.json({ data: budgets, summary });
});

module.exports.budgetRouter = budgetRouter;

// ─────────────────────────────────────────────────────────────
// notification.routes.js
// ─────────────────────────────────────────────────────────────
const notifRouter = express.Router();

// GET /notifications ─ Nagrik's notifications
notifRouter.get('/', authenticate, async (req, res) => {
  const notifs = await prisma.notification.findMany({
    where: { userId: req.user.id },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  const unreadCount = notifs.filter(n => !n.isRead).length;
  res.json({ data: notifs, unreadCount });
});

// PATCH /notifications/read-all
notifRouter.patch('/read-all', authenticate, async (req, res) => {
  await prisma.notification.updateMany({
    where: { userId: req.user.id, isRead: false },
    data: { isRead: true },
  });
  res.json({ success: true });
});

module.exports.notifRouter = notifRouter;
