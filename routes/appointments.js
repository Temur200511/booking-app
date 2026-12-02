const express = require('express');
const { body, param, validationResult } = require('express-validator');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Business rules
const OPENING_MINUTE = 9 * 60;   // 09:00 Tashkent time
const CLOSING_MINUTE = 20 * 60;  // 20:00 Tashkent time
const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000; // UTC+5, no daylight saving

function sendValidationErrors(res, errors) {
  return res.status(400).json({
    errors: errors.array().map((e) => ({ field: e.path, message: e.msg })),
  });
}

// Minutes since midnight in Tashkent time, and the Tashkent calendar date (YYYY-MM-DD)
function tashkentMinutes(date) {
  const local = new Date(date.getTime() + TASHKENT_OFFSET_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}
function tashkentDate(date) {
  return new Date(date.getTime() + TASHKENT_OFFSET_MS).toISOString().slice(0, 10);
}

// Checks that an appointment from start to end is within opening hours on a single day
function withinOpeningHours(start, end) {
  return (
    tashkentDate(start) === tashkentDate(end) &&
    tashkentMinutes(start) >= OPENING_MINUTE &&
    tashkentMinutes(end) <= CLOSING_MINUTE
  );
}

const idRule = param('id').isInt({ min: 1 }).withMessage('Appointment id must be a positive integer').toInt();

const createRules = [
  body('service_id').isInt({ min: 1 }).withMessage('service_id must be a positive integer').toInt(),
  body('staff_id').isInt({ min: 1 }).withMessage('staff_id must be a positive integer').toInt(),
  body('start_time')
    .isISO8601({ strict: true, strictSeparator: true })
    .withMessage('start_time must be an ISO 8601 date-time, e.g. 2026-12-10T10:00:00+05:00'),
  body('notes')
    .optional({ values: 'null' })
    .trim()
    .isLength({ max: 500 })
    .withMessage('Notes must be at most 500 characters'),
];

// Appointment with customer, staff and service names
const APPOINTMENT_SELECT = `
  SELECT a.id, a.start_time, a.end_time, a.status, a.price_at_booking, a.notes, a.created_at,
         a.user_id, u.full_name AS customer_name, u.email AS customer_email,
         a.staff_id, st.full_name AS staff_name,
         a.service_id, sv.name AS service_name, sv.duration_minutes
  FROM appointments a
  JOIN users u ON u.id = a.user_id
  JOIN staff st ON st.id = a.staff_id
  JOIN services sv ON sv.id = a.service_id
`;

// All appointment routes require login
router.use(requireAuth);

// GET /api/appointments - customers see their own; admins see all
router.get('/', async (req, res) => {
  const userFilter = req.user.role === 'admin' ? null : req.user.id;
  const result = await pool.query(
    `${APPOINTMENT_SELECT}
     WHERE ($1::int IS NULL OR a.user_id = $1)
     ORDER BY a.start_time DESC`,
    [userFilter]
  );
  res.status(200).json(result.rows);
});

// GET /api/appointments/:id - owner or admin only
router.get('/:id', idRule, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const result = await pool.query(`${APPOINTMENT_SELECT} WHERE a.id = $1`, [req.params.id]);
  const appointment = result.rows[0];

  // Return 404 (not 403) for other people's appointments, so ids cannot be probed (IDOR protection)
  if (!appointment || (req.user.role !== 'admin' && appointment.user_id !== req.user.id)) {
    return res.status(404).json({ error: 'Appointment not found' });
  }
  res.status(200).json(appointment);
});

// POST /api/appointments - book an appointment for the logged-in user
router.post('/', createRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const { service_id, staff_id, start_time, notes } = req.body;

  // 1. Service must exist and be active; its duration and price come from the database
  const serviceResult = await pool.query(
    'SELECT duration_minutes, price FROM services WHERE id = $1 AND is_active = TRUE',
    [service_id]
  );
  if (serviceResult.rows.length === 0) {
    return res.status(400).json({ error: 'Service is not available' });
  }
  const service = serviceResult.rows[0];

  // 2. Staff member must be active and provide this service
  const staffResult = await pool.query(
    `SELECT 1 FROM staff s
     JOIN staff_services ss ON ss.staff_id = s.id
     WHERE s.id = $1 AND s.is_active = TRUE AND ss.service_id = $2`,
    [staff_id, service_id]
  );
  if (staffResult.rows.length === 0) {
    return res.status(400).json({ error: 'This staff member does not provide this service' });
  }

  // 3. Time rules
  const start = new Date(start_time);
  const end = new Date(start.getTime() + service.duration_minutes * 60 * 1000);
  if (start <= new Date()) {
    return res.status(400).json({ error: 'Start time must be in the future' });
  }
  if (!withinOpeningHours(start, end)) {
    return res.status(400).json({ error: 'Appointment must be between 09:00 and 20:00 (Tashkent time)' });
  }

  // 4. Insert; the database exclusion constraint prevents double-booking
  try {
    const insert = await pool.query(
      `INSERT INTO appointments (user_id, staff_id, service_id, start_time, end_time, price_at_booking, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [req.user.id, staff_id, service_id, start, end, service.price, notes || null]
    );
    const result = await pool.query(`${APPOINTMENT_SELECT} WHERE a.id = $1`, [insert.rows[0].id]);
    res.status(201).json(result.rows[0]);
  } catch (err) {
    // 23P01 = exclusion_violation (time slot overlaps an existing booking)
    if (err.code === '23P01') {
      return res.status(409).json({ error: 'This time slot is already booked. Please choose another time.' });
    }
    throw err;
  }
});

module.exports = router;
