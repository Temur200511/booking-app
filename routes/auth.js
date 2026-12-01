const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

const SALT_ROUNDS = 12;
const TOKEN_LIFETIME_MS = 2 * 60 * 60 * 1000; // 2 hours

// Used when the email does not exist, so a failed login takes the same time
// either way and attackers cannot discover which emails are registered.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', SALT_ROUNDS);

// Cookie settings: httpOnly (JavaScript cannot read it), secure (HTTPS only in production),
// sameSite strict (not sent on cross-site requests, which helps prevent CSRF)
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
  maxAge: TOKEN_LIFETIME_MS,
};

function sendValidationErrors(res, errors) {
  return res.status(400).json({
    errors: errors.array().map((e) => ({ field: e.path, message: e.msg })),
  });
}

// Validation rules for registration (server-side; never trust the client)
const registerRules = [
  body('full_name')
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Full name must be 2-100 characters'),
  body('email')
    .trim()
    .toLowerCase()
    .isEmail()
    .withMessage('A valid email is required')
    .isLength({ max: 255 }),
  body('password')
    .isLength({ min: 8, max: 72 })
    .withMessage('Password must be 8-72 characters')
    .matches(/[A-Za-z]/)
    .withMessage('Password must contain a letter')
    .matches(/[0-9]/)
    .withMessage('Password must contain a number'),
  body('phone')
    .optional({ values: 'falsy' })
    .trim()
    .matches(/^\+?[0-9\s-]{7,20}$/)
    .withMessage('Phone number is not valid'),
];

// POST /api/auth/register - create a new customer account
router.post('/register', registerRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const { full_name, email, password, phone } = req.body;
  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  try {
    // Parameterised query ($1, $2...) prevents SQL injection.
    // Role is always 'customer' here - it is never taken from the request body.
    const result = await pool.query(
      `INSERT INTO users (full_name, email, phone, password_hash, role)
       VALUES ($1, $2, $3, $4, 'customer')
       RETURNING id, full_name, email, phone, role, created_at`,
      [full_name, email, phone || null, passwordHash]
    );
    return res.status(201).json({ user: result.rows[0] });
  } catch (err) {
    // 23505 = unique_violation (email already registered)
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Email is already registered' });
    }
    throw err;
  }
});

const loginRules = [
  body('email').trim().toLowerCase().isEmail().withMessage('A valid email is required'),
  body('password').isLength({ min: 1, max: 72 }).withMessage('Password is required'),
];

// POST /api/auth/login - check credentials and issue a JWT in an httpOnly cookie
router.post('/login', loginRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const { email, password } = req.body;

  const result = await pool.query(
    'SELECT id, full_name, email, role, password_hash FROM users WHERE email = $1',
    [email]
  );
  const user = result.rows[0];

  // Always run bcrypt.compare, even for unknown emails (timing-attack protection)
  const passwordOk = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);

  // Same message for wrong email and wrong password (no user enumeration)
  if (!user || !passwordOk) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const token = jwt.sign(
    { id: user.id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: '2h' }
  );

  res.cookie('token', token, cookieOptions);
  return res.status(200).json({
    user: { id: user.id, full_name: user.full_name, email: user.email, role: user.role },
  });
});

// POST /api/auth/logout - remove the token cookie
router.post('/logout', (req, res) => {
  res.clearCookie('token', { ...cookieOptions, maxAge: undefined });
  return res.status(200).json({ message: 'Logged out' });
});

// GET /api/auth/me - details of the logged-in user (protected route)
router.get('/me', requireAuth, async (req, res) => {
  const result = await pool.query(
    'SELECT id, full_name, email, phone, role, created_at FROM users WHERE id = $1',
    [req.user.id]
  );
  if (result.rows.length === 0) {
    return res.status(401).json({ error: 'User no longer exists' });
  }
  return res.status(200).json({ user: result.rows[0] });
});

module.exports = router;
