const jwt = require('jsonwebtoken');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

// ── Verify JWT token ──────────────────────────────────────────
const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Token required' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // Check session is still valid
    const session = await prisma.session.findUnique({
      where: { token },
      include: { user: true },
    });

    if (!session || session.expiresAt < new Date()) {
      return res.status(401).json({ error: 'Session expired, please login again' });
    }

    if (!session.user.isActive) {
      return res.status(403).json({ error: 'Account is deactivated' });
    }

    req.user = session.user;
    req.panchayatId = session.user.panchayatId;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid token' });
  }
};

// ── Role-based access ─────────────────────────────────────────
const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user.role)) {
    return res.status(403).json({
      error: `Access denied. Required roles: ${roles.join(', ')}`,
    });
  }
  next();
};

// Convenience aliases
const isOfficial = requireRole('SECRETARY', 'SARPANCH', 'ADMIN');
const isSarpanch = requireRole('SARPANCH', 'ADMIN');
const isAdmin    = requireRole('ADMIN');

module.exports = { authenticate, requireRole, isOfficial, isSarpanch, isAdmin };
