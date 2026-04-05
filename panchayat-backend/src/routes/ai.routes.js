const express = require('express');
const router = express.Router();
const { PrismaClient } = require('@prisma/client');
const Anthropic = require('@anthropic-ai/sdk');
const multer = require('multer');
const { authenticate } = require('../middleware/auth.middleware');

const prisma = new PrismaClient();
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });

// ── Load panchayat rule book from DB ─────────────────────────
async function loadRuleBook(panchayatId) {
  const docs = await prisma.document.findMany({
    where: { panchayatId, isActive: true },
    select: { title: true, titleHindi: true, type: true },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });

  // In production: use vector DB (pgvector / Pinecone) for semantic search
  // For now: return document titles as context (demo)
  return docs.map(d => `- ${d.titleHindi || d.title} (${d.type})`).join('\n');
}

// ── Build system prompt for panchayat AI ─────────────────────
async function buildSystemPrompt(panchayatId) {
  const panchayat = await prisma.panchayat.findUnique({
    where: { id: panchayatId },
    select: { name: true, nameHindi: true, district: true, contactPhone: true },
  });

  const docContext = await loadRuleBook(panchayatId);

  return `Tu ${panchayat.nameHindi || panchayat.name} ka AI assistant hai.
Tera kaam hai sirf is panchayat ke Rule Book aur uploaded documents ke hisaab se jawab dena.

Panchayat: ${panchayat.nameHindi || panchayat.name}, ${panchayat.district}
Contact: ${panchayat.contactPhone || 'Office se sampark karein'}

Uploaded Rule Book Documents:
${docContext || 'Abhi koi document upload nahi hua hai.'}

NIYAM (Rules):
1. SIRF in documents ki jankari ke basis par jawab de
2. Agar jankari nahi hai, toh office contact karne ko bol
3. Hindi mein jawab de, simple aur clear bhasha mein
4. Naam, dates, amounts sahi batao — guess mat karo
5. Emergency (bijli, paani, crime) mein 100/108/1916 help line batao
6. 3-4 sentences mein jawab de — zyada lamba mat karo

Agar koi personal ya sensitive sawaal puchhe (paisa, politics, religion), politely refuse karo.`;
}

// ── POST /ai/chat ─ Main AI chatbot endpoint ─────────────────
router.post('/chat', authenticate, async (req, res) => {
  const { message, sessionId, language = 'hi' } = req.body;

  if (!message?.trim()) {
    return res.status(400).json({ error: 'Message required' });
  }

  const systemPrompt = await buildSystemPrompt(req.panchayatId);

  let answer = '';
  const sourceDocIds = [];

  try {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 500,
      system: systemPrompt,
      messages: [{ role: 'user', content: message }],
    });

    answer = response.content[0].text;
  } catch (err) {
    console.error('Anthropic error:', err);
    answer = 'Maafi chahta hoon, AI abhi unavailable hai. Kripya panchayat office se sampark karein.';
  }

  // Save chat log for analytics
  await prisma.chatLog.create({
    data: {
      panchayatId: req.panchayatId,
      userId: req.user.id,
      sessionId: sessionId || 'unknown',
      question: message,
      answer,
      sourceDocIds,
      language,
    },
  });

  res.json({ success: true, answer, sessionId });
});

// ── POST /ai/chat (streaming version) ────────────────────────
router.post('/chat/stream', authenticate, async (req, res) => {
  const { message, language = 'hi' } = req.body;

  if (!message?.trim()) return res.status(400).json({ error: 'Message required' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const systemPrompt = await buildSystemPrompt(req.panchayatId);

  try {
    const stream = await anthropic.messages.stream({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 500,
      system: systemPrompt,
      messages: [{ role: 'user', content: message }],
    });

    let fullAnswer = '';
    for await (const chunk of stream) {
      if (chunk.type === 'content_block_delta' && chunk.delta.type === 'text_delta') {
        const text = chunk.delta.text;
        fullAnswer += text;
        res.write(`data: ${JSON.stringify({ text })}\n\n`);
      }
    }

    res.write('data: [DONE]\n\n');
    res.end();

    // Save log
    await prisma.chatLog.create({
      data: {
        panchayatId: req.panchayatId,
        userId: req.user.id,
        sessionId: 'stream',
        question: message,
        answer: fullAnswer,
        language,
      },
    });
  } catch (err) {
    res.write(`data: ${JSON.stringify({ error: 'AI unavailable' })}\n\n`);
    res.end();
  }
});

// ── POST /ai/transcribe ─ Voice → Hindi text ─────────────────
// Uses Web Speech API on frontend; this endpoint handles fallback
// In production: Google Cloud Speech-to-Text (Hindi)
router.post('/transcribe', authenticate, upload.single('audio'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Audio file required' });

  // In production: call Google Cloud Speech-to-Text API
  // const speechClient = new SpeechClient();
  // const [response] = await speechClient.recognize({
  //   audio: { content: req.file.buffer.toString('base64') },
  //   config: { encoding: 'WEBM_OPUS', sampleRateHertz: 48000, languageCode: 'hi-IN',
  //             alternativeLanguageCodes: ['en-IN', 'mr-IN'] },
  // });

  // Demo response for development
  res.json({
    success: true,
    transcript: 'Hamare ward mein paani ki supply subah nahi aati.',
    language: 'hi-IN',
    confidence: 0.95,
    duration: Math.round(req.file.size / 16000),
  });
});

// ── POST /ai/translate ─ Hindi → English translation ─────────
router.post('/translate', authenticate, async (req, res) => {
  const { text, from = 'hi', to = 'en' } = req.body;

  if (!text) return res.status(400).json({ error: 'Text required' });

  try {
    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 300,
      messages: [{
        role: 'user',
        content: `Translate this text from ${from} to ${to}. Reply with ONLY the translation, nothing else:\n\n${text}`,
      }],
    });

    res.json({
      success: true,
      original: text,
      translated: response.content[0].text.trim(),
      from,
      to,
    });
  } catch (err) {
    res.status(500).json({ error: 'Translation failed' });
  }
});

// ── POST /ai/chat/feedback ─ Helpful / not helpful ───────────
router.post('/chat/feedback', authenticate, async (req, res) => {
  const { chatLogId, helpful } = req.body;
  await prisma.chatLog.update({
    where: { id: chatLogId },
    data: { helpful },
  });
  res.json({ success: true });
});

// ── GET /ai/stats ─ Chat analytics for dashboard ─────────────
router.get('/stats', authenticate, async (req, res) => {
  const [total, helpful, topQuestions] = await Promise.all([
    prisma.chatLog.count({ where: { panchayatId: req.panchayatId } }),
    prisma.chatLog.count({ where: { panchayatId: req.panchayatId, helpful: true } }),
    prisma.chatLog.findMany({
      where: { panchayatId: req.panchayatId },
      select: { question: true },
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
  ]);

  res.json({
    totalChats: total,
    helpfulRate: total > 0 ? Math.round((helpful / total) * 100) : 0,
    recentQuestions: topQuestions.map(q => q.question),
  });
});

module.exports = router;
