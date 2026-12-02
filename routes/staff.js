const express = require('express');
const { body, param, query, validationResult } = require('express-validator');
const pool = require('../config/db');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

function sendValidationErrors(res, errors) {
  return res.status(400).json({
    errors: errors.array().map((e) => ({ field: e.path, message: e.msg })),
  });
}

const idRule = param('id').isInt({ min: 1 }).withMessage('Staff id must be a positive integer').toInt();

const staffRules = [
  body('full_name')
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Full name must be 2-100 characters'),
  body('specialty')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 100 })
    .withMessage('Specialty must be at most 100 characters'),
  body('is_active')
    .optional()
    .isBoolean({ strict: true })
    .withMessage('is_active must be true or false'),
  body('service_ids')
    .optional()
    .isArray({ max: 50 })
    .withMessage('service_ids must be an array'),
  body('service_ids.*')
    .isInt({ min: 1 })
    .withMessage('Each service id must be a positive integer')
    .toInt(),
];

// Staff with the list of services they provide, as a JSON array
const STAFF_SELECT = `
  SELECT s.id, s.full_name, s.specialty, s.is_active,
         COALESCE(
           json_agg(json_build_object('id', sv.id, 'name', sv.name) ORDER BY sv.id)
             FILTER (WHERE sv.id IS NOT NULL),
           '[]'
         ) AS services
  FROM staff s
  LEFT JOIN staff_services ss ON ss.staff_id = s.id
  LEFT JOIN services sv ON sv.id = ss.service_id
`;

async function getStaffById(id) {
  const result = await pool.query(`${STAFF_SELECT} WHERE s.id = $1 GROUP BY s.id`, [id]);
  return result.rows[0];
}

// Replace the services linked to a staff member (runs inside a transaction)
async function setStaffServices(client, staffId, serviceIds) {
  await client.query('DELETE FROM staff_services WHERE staff_id = $1', [staffId]);
  const uniqueIds = [...new Set(serviceIds)];
  for (const serviceId of uniqueIds) {
    await client.query(
      'INSERT INTO staff_services (staff_id, service_id) VALUES ($1, $2)',
      [staffId, serviceId]
    );
  }
}

// GET /api/staff - active staff (public); optional ?service_id= filter
router.get(
  '/',
  query('service_id').optional().isInt({ min: 1 }).withMessage('service_id must be a positive integer').toInt(),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return sendValidationErrors(res, errors);

    const serviceId = req.query.service_id || null;
    const result = await pool.query(
      `${STAFF_SELECT}
       WHERE s.is_active = TRUE
         AND ($1::int IS NULL OR EXISTS (
           SELECT 1 FROM staff_services x WHERE x.staff_id = s.id AND x.service_id = $1
         ))
       GROUP BY s.id
       ORDER BY s.id`,
      [serviceId]
    );
    res.status(200).json(result.rows);
  }
);

// GET /api/staff/admin/all - all staff including inactive (admin)
router.get('/admin/all', requireAuth, requireAdmin, async (req, res) => {
  const result = await pool.query(`${STAFF_SELECT} GROUP BY s.id ORDER BY s.id`);
  res.status(200).json(result.rows);
});

// GET /api/staff/:id - one active staff member (public)
router.get('/:id', idRule, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const staff = await getStaffById(req.params.id);
  if (!staff || !staff.is_active) {
    return res.status(404).json({ error: 'Staff member not found' });
  }
  res.status(200).json(staff);
});

// POST /api/staff - create a staff member and link services (admin, transaction)
router.post('/', requireAuth, requireAdmin, staffRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const { full_name, specialty, is_active, service_ids } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO staff (full_name, specialty, is_active)
       VALUES ($1, $2, $3) RETURNING id`,
      [full_name, specialty || null, is_active === undefined ? true : is_active]
    );
    const staffId = result.rows[0].id;
    await setStaffServices(client, staffId, service_ids || []);
    await client.query('COMMIT');
    res.status(201).json(await getStaffById(staffId));
  } catch (err) {
    await client.query('ROLLBACK');
    // 23503 = foreign_key_violation (a service id does not exist)
    if (err.code === '23503') {
      return res.status(400).json({ error: 'One or more service ids do not exist' });
    }
    throw err;
  } finally {
    client.release();
  }
});

// PUT /api/staff/:id - update a staff member; replaces services if service_ids is sent (admin, transaction)
router.put('/:id', requireAuth, requireAdmin, idRule, staffRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const { full_name, specialty, is_active, service_ids } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE staff
       SET full_name = $1, specialty = $2, is_active = COALESCE($3, is_active)
       WHERE id = $4 RETURNING id`,
      [full_name, specialty || null, is_active === undefined ? null : is_active, req.params.id]
    );
    if (result.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Staff member not found' });
    }
    if (service_ids !== undefined) {
      await setStaffServices(client, req.params.id, service_ids);
    }
    await client.query('COMMIT');
    res.status(200).json(await getStaffById(req.params.id));
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23503') {
      return res.status(400).json({ error: 'One or more service ids do not exist' });
    }
    throw err;
  } finally {
    client.release();
  }
});

// DELETE /api/staff/:id - delete a staff member (admin)
// Refused if appointments reference them (ON DELETE RESTRICT); deactivate instead.
router.delete('/:id', requireAuth, requireAdmin, idRule, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  try {
    const result = await pool.query('DELETE FROM staff WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Staff member not found' });
    }
    res.status(204).send();
  } catch (err) {
    if (err.code === '23503') {
      return res.status(409).json({
        error: 'Staff member has appointments and cannot be deleted. Set them to inactive instead.',
      });
    }
    throw err;
  }
});

module.exports = router;
