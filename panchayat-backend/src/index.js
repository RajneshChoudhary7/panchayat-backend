require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const rateLimit = require('express-rate-limit');

const app = express();

// ── Middleware ──────────────────────────────────────────
app.use(helmet());
app.use(compression());
app.use(morgan('combined'));
app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',') || '*',
  credentials: true,
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Global rate limiter
app.use(rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  message: { error: 'Too many requests, please try again later.' },
}));

// ── Routes ──────────────────────────────────────────────
app.use('/api/v1/auth',        require('./routes/auth.routes'));
app.use('/api/v1/complaints',  require('./routes/complaint.routes'));
app.use('/api/v1/ai',          require('./routes/ai.routes'));
app.use('/api/v1/documents',   require('./routes/document.routes'));
app.use('/api/v1/notices',     require('./routes/notice.routes'));
app.use('/api/v1/schemes',     require('./routes/scheme.routes'));
app.use('/api/v1/budget',      require('./routes/budget.routes'));
app.use('/api/v1/tax',         require('./routes/tax.routes'));
app.use('/api/v1/dashboard',   require('./routes/dashboard.routes'));
app.use('/api/v1/notifications', require('./routes/notification.routes'));

// ── Health check ────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', service: 'Panchayat API', timestamp: new Date() });
});

// ── 404 handler ─────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// ── Global error handler ────────────────────────────────
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error',
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🏛️  Panchayat API running on port ${PORT}`);
});

module.exports = app;
