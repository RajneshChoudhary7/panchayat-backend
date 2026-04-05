const express = require('express');
const router = express.Router();
const { PrismaClient } = require('@prisma/client');
const multer = require('multer');
const cloudinary = require('../services/cloudinary.service');
const { authenticate, isOfficial } = require('../middleware/auth.middleware');

const prisma = new PrismaClient();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf', 'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'text/plain'];
    allowed.includes(file.mimetype) ? cb(null, true) : cb(new Error('Only PDF, Word, TXT allowed'));
  },
});

// ── POST /documents ─ Upload rule book document ───────────────
router.post('/', authenticate, isOfficial, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'File required' });

  const { title, titleHindi, description, type } = req.body;

  // Upload to Cloudinary
  const result = await cloudinary.uploadBuffer(
    req.file.buffer,
    `panchayat/${req.panchayatId}/documents`,
    'raw'
  );

  const doc = await prisma.document.create({
    data: {
      panchayatId: req.panchayatId,
      title: title || req.file.originalname,
      titleHindi,
      description,
      type: type || 'OTHER',
      fileUrl: result.secure_url,
      fileType: req.file.mimetype.split('/')[1],
      fileSizeKb: Math.round(req.file.size / 1024),
      uploadedById: req.user.id,
      isProcessed: false,
    },
  });

  // Trigger async AI processing (in production: use a job queue like Bull)
  processDocumentForAI(doc.id, req.file.buffer, req.file.mimetype).catch(console.error);

  res.status(201).json({ success: true, document: doc });
});

// ── Async: Extract text + prepare for AI (RAG) ───────────────
async function processDocumentForAI(docId, buffer, mimetype) {
  // In production: 
  // 1. Extract text from PDF/DOCX
  // 2. Chunk into 500-token segments
  // 3. Generate embeddings via OpenAI/Cohere
  // 4. Store in pgvector or Pinecone
  // 5. Update embeddingIds in DB

  // For now: just mark as processed
  await new Promise(r => setTimeout(r, 2000)); // simulate processing
  await prisma.document.update({
    where: { id: docId },
    data: { isProcessed: true, processedAt: new Date() },
  });
  console.log(`✅ Document ${docId} processed for AI`);
}

// ── GET /documents ─ List all documents ──────────────────────
router.get('/', authenticate, async (req, res) => {
  const { type, isActive = 'true' } = req.query;

  const docs = await prisma.document.findMany({
    where: {
      panchayatId: req.panchayatId,
      ...(type && { type }),
      isActive: isActive === 'true',
    },
    orderBy: { createdAt: 'desc' },
  });

  res.json({ data: docs, total: docs.length });
});

// ── DELETE /documents/:id ─ Deactivate document ──────────────
router.delete('/:id', authenticate, isOfficial, async (req, res) => {
  await prisma.document.update({
    where: { id: req.params.id },
    data: { isActive: false },
  });
  res.json({ success: true, message: 'Document deactivated from AI knowledge base' });
});

// ── PATCH /documents/:id/toggle ─ Active/Inactive toggle ─────
router.patch('/:id/toggle', authenticate, isOfficial, async (req, res) => {
  const doc = await prisma.document.findFirst({
    where: { id: req.params.id, panchayatId: req.panchayatId },
  });

  if (!doc) return res.status(404).json({ error: 'Document not found' });

  const updated = await prisma.document.update({
    where: { id: req.params.id },
    data: { isActive: !doc.isActive },
  });

  res.json({ success: true, isActive: updated.isActive });
});

module.exports = router;
