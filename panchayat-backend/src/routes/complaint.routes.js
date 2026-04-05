const express = require('express');
const router = express.Router();
const { body, query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const multer = require('multer');
const cloudinary = require('../services/cloudinary.service');
const sms = require('../services/sms.service');
const { authenticate, isOfficial } = require('../middleware/auth.middleware');

const prisma = new PrismaClient();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

// ── Generate unique tracking ID ───────────────────────────────
async function generateTrackingId(panchayatId) {
  const year = new Date().getFullYear();
  const count = await prisma.complaint.count({ where: { panchayatId } });
  return `GPC-${year}-${String(count + 1).padStart(6, '0')}`;
}

// ── POST /complaints ─ Submit complaint (text or voice) ───────
router.post('/', authenticate,
  upload.fields([
    { name: 'audio', maxCount: 1 },
    { name: 'images', maxCount: 5 },
  ]),
  [
    body('description').notEmpty().withMessage('Description required'),
    body('category').optional().isIn(['SADAK','PAANI','BIJLI','NALI','SAFAI','RATION','AAWAAS','SHIKSHA','SWASTHYA','ANYA']),
    body('priority').optional().isInt({ min: 1, max: 4 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const {
      description, descriptionHindi, category, priority,
      latitude, longitude, locationDesc,
      transcriptOriginal, transcriptHindi, transcriptEnglish,
      wardId,
    } = req.body;

    let audioUrl = null;
    let imageUrls = [];

    // Upload audio to Cloudinary
    if (req.files?.audio?.[0]) {
      const result = await cloudinary.uploadBuffer(
        req.files.audio[0].buffer,
        `panchayat/${req.panchayatId}/audio`,
        'video' // Cloudinary stores audio as video
      );
      audioUrl = result.secure_url;
    }

    // Upload images
    if (req.files?.images) {
      const uploads = await Promise.all(
        req.files.images.map(f =>
          cloudinary.uploadBuffer(f.buffer, `panchayat/${req.panchayatId}/complaints`)
        )
      );
      imageUrls = uploads.map(u => u.secure_url);
    }

    const trackingId = await generateTrackingId(req.panchayatId);

    const complaint = await prisma.complaint.create({
      data: {
        trackingId,
        panchayatId: req.panchayatId,
        submitterId: req.user.id,
        wardId: wardId || req.user.wardId,
        description,
        descriptionHindi,
        category: category || 'ANYA',
        priority: priority ? parseInt(priority) : 1,
        audioUrl,
        imageUrls,
        transcriptOriginal,
        transcriptHindi,
        transcriptEnglish,
        latitude: latitude ? parseFloat(latitude) : null,
        longitude: longitude ? parseFloat(longitude) : null,
        locationDesc,
        statusLogs: {
          create: { toStatus: 'PENDING' },
        },
      },
      include: { ward: true },
    });

    // SMS confirmation to nagrik
    await sms.send(
      req.user.phone,
      `✅ Aapki shikayat darj ho gayi hai.\nTracking ID: ${trackingId}\nStatus: ${process.env.APP_URL}/track/${trackingId}`
    );

    res.status(201).json({
      success: true,
      trackingId,
      complaint,
    });
  }
);

// ── GET /complaints ─ List (with filters) ─────────────────────
router.get('/', authenticate, async (req, res) => {
  const {
    status, category, wardId,
    page = 1, limit = 20,
    from, to, priority,
  } = req.query;

  const where = { panchayatId: req.panchayatId };

  // Nagrik can only see their own complaints
  if (req.user.role === 'NAGRIK') {
    where.submitterId = req.user.id;
  }

  if (status)   where.status = status;
  if (category) where.category = category;
  if (wardId)   where.wardId = wardId;
  if (priority) where.priority = parseInt(priority);
  if (from || to) {
    where.createdAt = {};
    if (from) where.createdAt.gte = new Date(from);
    if (to)   where.createdAt.lte = new Date(to);
  }

  const [total, complaints] = await Promise.all([
    prisma.complaint.count({ where }),
    prisma.complaint.findMany({
      where,
      include: {
        submitter: { select: { name: true, phone: true } },
        ward: { select: { wardNumber: true, wardName: true } },
        assignee: { select: { name: true } },
        _count: { select: { comments: true } },
      },
      orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * limit,
      take: parseInt(limit),
    }),
  ]);

  res.json({
    data: complaints,
    pagination: { total, page: parseInt(page), limit: parseInt(limit), pages: Math.ceil(total / limit) },
  });
});

// ── GET /complaints/track/:trackingId ─ Public tracking ───────
router.get('/track/:trackingId', async (req, res) => {
  const complaint = await prisma.complaint.findUnique({
    where: { trackingId: req.params.trackingId },
    include: {
      ward: true,
      statusLogs: { orderBy: { changedAt: 'asc' } },
      comments: {
        where: { isInternal: false },
        include: { user: { select: { name: true, role: true } } },
        orderBy: { createdAt: 'asc' },
      },
    },
  });

  if (!complaint) return res.status(404).json({ error: 'Complaint not found' });

  // Hide sensitive submitter info for public endpoint
  res.json({
    trackingId: complaint.trackingId,
    category: complaint.category,
    status: complaint.status,
    priority: complaint.priority,
    createdAt: complaint.createdAt,
    resolvedAt: complaint.resolvedAt,
    ward: complaint.ward,
    statusLogs: complaint.statusLogs,
    publicComments: complaint.comments,
  });
});

// ── GET /complaints/:id ─ Single complaint detail ─────────────
router.get('/:id', authenticate, async (req, res) => {
  const complaint = await prisma.complaint.findFirst({
    where: {
      id: req.params.id,
      panchayatId: req.panchayatId,
      ...(req.user.role === 'NAGRIK' && { submitterId: req.user.id }),
    },
    include: {
      submitter: { select: { name: true, phone: true, wardId: true } },
      assignee: { select: { name: true, phone: true } },
      ward: true,
      comments: {
        where: req.user.role === 'NAGRIK' ? { isInternal: false } : {},
        include: { user: { select: { name: true, role: true } } },
        orderBy: { createdAt: 'asc' },
      },
      statusLogs: { orderBy: { changedAt: 'asc' } },
    },
  });

  if (!complaint) return res.status(404).json({ error: 'Complaint not found' });
  res.json(complaint);
});

// ── PATCH /complaints/:id/status ─ Update status (officials) ──
router.patch('/:id/status', authenticate, isOfficial,
  [body('status').isIn(['ACKNOWLEDGED','IN_PROGRESS','RESOLVED','REJECTED'])],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { status, note, assigneeId } = req.body;

    const existing = await prisma.complaint.findFirst({
      where: { id: req.params.id, panchayatId: req.panchayatId },
      include: { submitter: true },
    });

    if (!existing) return res.status(404).json({ error: 'Complaint not found' });

    const updated = await prisma.complaint.update({
      where: { id: req.params.id },
      data: {
        status,
        assigneeId: assigneeId || existing.assigneeId,
        ...(status === 'RESOLVED' && {
          resolvedAt: new Date(),
          resolutionNote: note,
        }),
        statusLogs: {
          create: {
            fromStatus: existing.status,
            toStatus: status,
            note,
          },
        },
      },
    });

    // SMS alert to nagrik
    const statusMessages = {
      ACKNOWLEDGED: 'aapki shikayat prapt ho gayi hai aur review ho rahi hai',
      IN_PROGRESS: 'aapki shikayat par kaam shuru ho gaya hai',
      RESOLVED: 'aapki shikayat resolve kar di gayi hai',
      REJECTED: note ? `aapki shikayat reject hui: ${note}` : 'aapki shikayat reject hui',
    };

    await sms.send(
      existing.submitter.phone,
      `🏛️ Panchayat Update\nShikayat ${existing.trackingId}: ${statusMessages[status]}\nTrack: ${process.env.APP_URL}/track/${existing.trackingId}`
    );

    res.json({ success: true, complaint: updated });
  }
);

// ── POST /complaints/:id/comments ─────────────────────────────
router.post('/:id/comments', authenticate,
  [body('comment').notEmpty().trim()],
  async (req, res) => {
    const { comment, isInternal } = req.body;
    const isOfficialUser = ['SECRETARY','SARPANCH','ADMIN'].includes(req.user.role);

    const newComment = await prisma.complaintComment.create({
      data: {
        complaintId: req.params.id,
        userId: req.user.id,
        comment,
        isInternal: isOfficialUser && isInternal === true,
      },
      include: { user: { select: { name: true, role: true } } },
    });

    res.status(201).json(newComment);
  }
);

module.exports = router;
