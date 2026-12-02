const express = require('express');
const { body, param, validationResult } = require('express-validator');
const pool = require('../config/db');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

function sendValidationErrors(res, errors) {
  return res.status(400).json({
    errors: errors.array().map((e) => ({ field: e.path, message: e.msg })),
  });
}

const idRule = param('id').isInt({ min: 1 }).withMessage('Service id must be a positive integer').toInt();

const serviceRules = [
  body('name')
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Name must be 2-100 characters'),
  body('description')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 500 })
    .withMessage('Description must be at most 500 characters'),
  body('duration_minutes')
    .isInt({ min: 5, max: 480 })
    .withMessage('Duration must be a whole number between 5 and 480 minutes')
    .toInt(),
  body('price')
    .isFloat({ min: 0, max: 100000000 })
    .withMessage('Price must be a number from 0 to 100,000,000')
    .toFloat(),
  body('is_active')
    .optional()
    .isBoolean({ strict: true })
    .withMessage('is_active must be true or false'),
];

const SERVICE_COLUMNS = 'id, name, description, duration_minutes, price, is_active';

// GET /api/services - list active services (public)
router.get('/', async (req, res) => {
  const result = await pool.query(
    `SELECT ${SERVICE_COLUMNS} FROM services WHERE is_active = TRUE ORDER BY id`
  );
  res.status(200).json(result.rows);
});

// GET /api/services/admin/all - list all services including inactive (admin)
// Defined before '/:id' so "admin" is not treated as an id.
router.get('/admin/all', requireAuth, requireAdmin, async (req, res) => {
  const result = await pool.query(`SELECT ${SERVICE_COLUMNS} FROM services ORDER BY id`);
  res.status(200).json(result.rows);
});

// GET /api/services/:id - one active service (public)
router.get('/:id', idRule, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const result = await pool.query(
    `SELECT ${SERVICE_COLUMNS} FROM services WHERE id = $1 AND is_active = TRUE`,
    [req.params.id]
  );
  if (result.rows.length === 0) {
    return res.status(404).json({ error: 'Service not found' });
  }
  res.status(200).json(result.rows[0]);
});

// POST /api/services - create a service (admin)
router.post('/', requireAuth, requireAdmin, serviceRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const { name, description, duration_minutes, price, is_active } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO services (name, description, duration_minutes, price, is_active)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${SERVICE_COLUMNS}`,
      [name, description || null, duration_minutes, price, is_active === undefined ? true : is_active]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'A service with this name already exists' });
    }
    throw err;
  }
});

// PUT /api/services/:id - update a service (admin)
router.put('/:id', requireAuth, requireAdmin, idRule, serviceRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const { name, description, duration_minutes, price, is_active } = req.body;
  try {
    const result = await pool.query(
      `UPDATE services
       SET name = $1, description = $2, duration_minutes = $3, price = $4,
           is_active = COALESCE($5, is_active)
       WHERE id = $6
       RETURNING ${SERVICE_COLUMNS}`,
      [name, description || null, duration_minutes, price,
       is_active === undefined ? null : is_active, req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }
    res.status(200).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'A service with this name already exists' });
    }
    throw err;
  }
});

// DELETE /api/services/:id - delete a service (admin)
// Refused if appointments reference it (ON DELETE RESTRICT); deactivate it instead.
router.delete('/:id', requireAuth, requireAdmin, idRule, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  try {
    const result = await pool.query('DELETE FROM services WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Service not found' });
    }
    res.status(204).send();
  } catch (err) {
    // 23503 = foreign_key_violation (service is used by appointments)
    if (err.code === '23503') {
      return res.status(409).json({
        error: 'Service has appointments and cannot be deleted. Set it to inactive instead.',
      });
    }
    throw err;
  }
});

module.exports = router;
