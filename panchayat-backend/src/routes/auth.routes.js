const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { v4: uuidv4 } = require('uuid');
const dayjs = require('dayjs');
const prisma = new PrismaClient();

// Strict rate limit for OTP
const otpLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 5 });

// ── Utility: Send SMS via MSG91 ───────────────────────────────
async function sendOTP(phone, otp) {
  // In production: use MSG91, Twilio, or Fast2SMS
  // For dev: just log
  if (process.env.NODE_ENV === 'development') {
    console.log(`📱 OTP for ${phone}: ${otp}`);
    return true;
  }

  const axios = require('axios');
  try {
    await axios.get('https://api.msg91.com/api/sendotp.php', {
      params: {
        authkey: process.env.MSG91_KEY,
        mobile: `91${phone}`,
        message: `${otp} is your Gram Panchayat Portal OTP. Valid for 10 minutes. Do not share.`,
        otp,
      },
    });
    return true;
  } catch (e) {
    console.error('SMS failed:', e.message);
    return false;
  }
}

// ── POST /auth/send-otp ───────────────────────────────────────
// Nagrik apna phone number deta hai, OTP aata hai
router.post(
  '/send-otp',
  otpLimiter,
  [body('phone').isMobilePhone('en-IN').withMessage('Valid Indian phone number required')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { phone } = req.body;
    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    // Invalidate old OTPs
    await prisma.oTP.updateMany({
      where: { phone, used: false },
      data: { used: true },
    });

    await prisma.oTP.create({
      data: {
        phone,
        code: otp,
        expiresAt: dayjs().add(10, 'minute').toDate(),
      },
    });

    const sent = await sendOTP(phone, otp);

    res.json({
      success: true,
      message: sent ? 'OTP sent to your phone' : 'OTP generated (dev mode)',
      ...(process.env.NODE_ENV === 'development' && { otp }), // Only in dev!
    });
  }
);

// ── POST /auth/verify-otp ─────────────────────────────────────
// OTP verify karo, JWT token lo
router.post(
  '/verify-otp',
  otpLimiter,
  [
    body('phone').isMobilePhone('en-IN'),
    body('otp').isLength({ min: 6, max: 6 }).isNumeric(),
    body('panchayatId').notEmpty(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ errors: errors.array() });

    const { phone, otp, panchayatId } = req.body;

    // Find valid OTP
    const otpRecord = await prisma.oTP.findFirst({
      where: {
        phone,
        code: otp,
        used: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!otpRecord) {
      return res.status(400).json({ error: 'Invalid or expired OTP' });
    }

    // Mark OTP used
    await prisma.oTP.update({ where: { id: otpRecord.id }, data: { used: true } });

    // Find or create user
    let user = await prisma.user.findUnique({ where: { phone } });

    if (!user) {
      user = await prisma.user.create({
        data: {
          phone,
          name: `Nagrik ${phone.slice(-4)}`, // Placeholder name
          panchayatId,
          isVerified: true,
        },
      });
    }

    // Update last login
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });

    // Create session token
    const token = jwt.sign({ userId: user.id }, process.env.JWT_SECRET, {
      expiresIn: '30d',
    });

    await prisma.session.create({
      data: {
        userId: user.id,
        token,
        expiresAt: dayjs().add(30, 'day').toDate(),
      },
    });

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        phone: user.phone,
        role: user.role,
        panchayatId: user.panchayatId,
        isNewUser: !user.name || user.name.startsWith('Nagrik'),
      },
    });
  }
);

// ── POST /auth/update-profile ─────────────────────────────────
router.post('/update-profile', require('../middleware/auth.middleware').authenticate,
  [
    body('name').optional().trim().isLength({ min: 2 }),
    body('nameHindi').optional().trim(),
    body('wardId').optional(),
  ],
  async (req, res) => {
    const { name, nameHindi, wardId, address } = req.body;
    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: { name, nameHindi, wardId, address },
    });
    res.json({ success: true, user: updated });
  }
);

// ── POST /auth/logout ─────────────────────────────────────────
router.post('/logout', require('../middleware/auth.middleware').authenticate,
  async (req, res) => {
    const token = req.headers.authorization?.split(' ')[1];
    await prisma.session.deleteMany({ where: { token } });
    res.json({ success: true, message: 'Logged out' });
  }
);

module.exports = router;
