require('dotenv').config();
const express = require('express');
const path = require('path');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const servicesRouter = require('./routes/services');
const staffRouter = require('./routes/staff');
const appointmentsRouter = require('./routes/appointments');
const authRouter = require('./routes/auth');

const app = express();
const PORT = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Render (and Cloudflare in front of it) forwards requests through a proxy.
// Trusting one proxy hop lets req.ip be the client's IP (needed for rate limiting)
// and req.secure reflect the original HTTPS connection.
app.set('trust proxy', 1);

// Security headers (Content-Security-Policy, HSTS, X-Frame-Options, etc.)
// and removal of the X-Powered-By header
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'],
        styleSrc: ["'self'", 'https://cdn.jsdelivr.net'],
        fontSrc: ["'self'", 'https://cdn.jsdelivr.net'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: isProduction ? [] : null,
      },
    },
  })
);

// CORS: only the origins listed in ALLOWED_ORIGINS may call the API from a browser.
// Requests with no Origin header (same-origin page loads, curl) are allowed.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(
  '/api',
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(null, false); // no CORS headers -> the browser blocks the response
    },
    credentials: true,
  })
);

// Rate limiting
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  limit: 300,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' },
});

// Stricter limit for login: only FAILED attempts count (brute-force protection)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many failed login attempts, please try again in 15 minutes' },
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many accounts created, please try again later' },
});

app.use('/api', apiLimiter);
app.use('/api/auth/login', loginLimiter);
app.use('/api/auth/register', registerLimiter);

// Parse JSON bodies; reject bodies larger than 10 KB
app.use(express.json({ limit: '10kb' }));
// Parse cookies so the JWT can be read from req.cookies.token
app.use(cookieParser());

// Frontend files (HTML, CSS, JS) from the public folder
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Temporary diagnostic: shows how the server sees the client IP.
// Only enabled when DEBUG_IP=true; used once to verify the trust proxy setting on Render.
if (process.env.DEBUG_IP === 'true') {
  app.get('/api/debug/ip', (req, res) => {
    res.json({ ip: req.ip, xForwardedFor: req.headers['x-forwarded-for'] || null });
  });
}

app.use('/api/services', servicesRouter);
app.use('/api/staff', staffRouter);
app.use('/api/appointments', appointmentsRouter);
app.use('/api/auth', authRouter);

// Unknown API routes -> 404
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Central error handler -> 500 (details are logged, not sent to the client)
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

// In Express 5 the callback also receives startup errors (e.g. port already in use)
app.listen(PORT, (err) => {
  if (err) {
    console.error(`Failed to start server on port ${PORT}:`, err.code || err.message);
    process.exit(1);
  }
  console.log(`Server running on port ${PORT}`);
});
