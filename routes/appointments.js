const express = require('express');
const { body, param, query, validationResult } = require('express-validator');
const pool = require('../config/db');
const { requireAuth, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// Business rules
const OPENING_MINUTE = 9 * 60;   // 09:00 Tashkent time
const CLOSING_MINUTE = 20 * 60;  // 20:00 Tashkent time
const SLOT_STEP_MINUTES = 30;    // offered start times every 30 minutes
const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000; // UTC+5, no daylight saving
const ACTIVE_STATUSES = ['booked', 'confirmed'];
const ALL_STATUSES = ['booked', 'confirmed', 'completed', 'cancelled'];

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

// Checks the service is active and the staff member (active) provides it.
// Returns the service row, or null.
async function getBookableService(staffId, serviceId) {
  const result = await pool.query(
    `SELECT sv.duration_minutes, sv.price
     FROM services sv
     JOIN staff_services ss ON ss.service_id = sv.id
     JOIN staff s ON s.id = ss.staff_id
     WHERE sv.id = $1 AND sv.is_active = TRUE AND s.id = $2 AND s.is_active = TRUE`,
    [serviceId, staffId]
  );
  return result.rows[0] || null;
}

// Loads an appointment the current user may access (owner or admin). Returns the row, or null.
async function findAccessibleAppointment(id, user) {
  const result = await pool.query(
    'SELECT id, user_id, staff_id, service_id, status FROM appointments WHERE id = $1',
    [id]
  );
  const appointment = result.rows[0];
  if (!appointment) return null;
  if (user.role !== 'admin' && appointment.user_id !== user.id) return null;
  return appointment;
}

const idRule = param('id').isInt({ min: 1 }).withMessage('Appointment id must be a positive integer').toInt();

const startTimeRule = body('start_time')
  .isISO8601({ strict: true, strictSeparator: true })
  .withMessage('start_time must be an ISO 8601 date-time, e.g. 2026-12-10T10:00:00+05:00');

const notesRule = body('notes')
  .optional({ values: 'null' })
  .trim()
  .isLength({ max: 500 })
  .withMessage('Notes must be at most 500 characters');

const createRules = [
  body('service_id').isInt({ min: 1 }).withMessage('service_id must be a positive integer').toInt(),
  body('staff_id').isInt({ min: 1 }).withMessage('staff_id must be a positive integer').toInt(),
  startTimeRule,
  notesRule,
];

const rescheduleRules = [
  idRule,
  startTimeRule,
  body('staff_id').optional().isInt({ min: 1 }).withMessage('staff_id must be a positive integer').toInt(),
  notesRule,
];

const statusRules = [
  idRule,
  body('status').isIn(ALL_STATUSES).withMessage(`status must be one of: ${ALL_STATUSES.join(', ')}`),
];

const availabilityRules = [
  query('staff_id').isInt({ min: 1 }).withMessage('staff_id must be a positive integer').toInt(),
  query('service_id').isInt({ min: 1 }).withMessage('service_id must be a positive integer').toInt(),
  query('date')
    .matches(/^\d{4}-\d{2}-\d{2}$/)
    .withMessage('date must be in YYYY-MM-DD format')
    .bail()
    .isISO8601({ strict: true })
    .withMessage('date is not a valid calendar date'),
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

async function getAppointmentDetails(id) {
  const result = await pool.query(`${APPOINTMENT_SELECT} WHERE a.id = $1`, [id]);
  return result.rows[0];
}

// GET /api/appointments/availability - free start times (public; shows times only, not who booked)
router.get('/availability', availabilityRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const { staff_id, service_id, date } = req.query;

  const service = await getBookableService(staff_id, service_id);
  if (!service) {
    return res.status(400).json({ error: 'This staff member does not provide this service' });
  }

  const dayOpen = new Date(`${date}T09:00:00+05:00`);
  const dayClose = new Date(`${date}T20:00:00+05:00`);

  // Existing active bookings for this staff member on that day
  const busyResult = await pool.query(
    `SELECT start_time, end_time FROM appointments
     WHERE staff_id = $1 AND status <> 'cancelled'
       AND start_time < $3 AND end_time > $2`,
    [staff_id, dayOpen, dayClose]
  );
  const busy = busyResult.rows;

  const durationMs = service.duration_minutes * 60 * 1000;
  const now = new Date();
  const slots = [];

  for (
    let start = new Date(dayOpen);
    start.getTime() + durationMs <= dayClose.getTime();
    start = new Date(start.getTime() + SLOT_STEP_MINUTES * 60 * 1000)
  ) {
    const end = new Date(start.getTime() + durationMs);
    const overlaps = busy.some((b) => start < new Date(b.end_time) && end > new Date(b.start_time));
    if (start > now && !overlaps) {
      const minutes = tashkentMinutes(start);
      const label = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
      slots.push({ start: start.toISOString(), label });
    }
  }

  res.status(200).json({
    date,
    staff_id,
    service_id,
    duration_minutes: service.duration_minutes,
    slots,
  });
});

// All routes below require login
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

  const appointment = await getAppointmentDetails(req.params.id);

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

  // 1. Service must be active and provided by this (active) staff member;
  //    duration and price come from the database, never from the client
  const service = await getBookableService(staff_id, service_id);
  if (!service) {
    return res.status(400).json({ error: 'This staff member does not provide this service' });
  }

  // 2. Time rules
  const start = new Date(start_time);
  const end = new Date(start.getTime() + service.duration_minutes * 60 * 1000);
  if (start <= new Date()) {
    return res.status(400).json({ error: 'Start time must be in the future' });
  }
  if (!withinOpeningHours(start, end)) {
    return res.status(400).json({ error: 'Appointment must be between 09:00 and 20:00 (Tashkent time)' });
  }

  // 3. Insert; the database exclusion constraint prevents double-booking
  try {
    const insert = await pool.query(
      `INSERT INTO appointments (user_id, staff_id, service_id, start_time, end_time, price_at_booking, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [req.user.id, staff_id, service_id, start, end, service.price, notes || null]
    );
    res.status(201).json(await getAppointmentDetails(insert.rows[0].id));
  } catch (err) {
    // 23P01 = exclusion_violation (time slot overlaps an existing booking)
    if (err.code === '23P01') {
      return res.status(409).json({ error: 'This time slot is already booked. Please choose another time.' });
    }
    throw err;
  }
});

// PUT /api/appointments/:id - reschedule (owner or admin); service stays the same
router.put('/:id', rescheduleRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const appointment = await findAccessibleAppointment(req.params.id, req.user);
  if (!appointment) {
    return res.status(404).json({ error: 'Appointment not found' });
  }
  if (!ACTIVE_STATUSES.includes(appointment.status)) {
    return res.status(409).json({ error: `A ${appointment.status} appointment cannot be rescheduled` });
  }

  const staffId = req.body.staff_id || appointment.staff_id;
  const service = await getBookableService(staffId, appointment.service_id);
  if (!service) {
    return res.status(400).json({ error: 'This staff member does not provide this service' });
  }

  const start = new Date(req.body.start_time);
  const end = new Date(start.getTime() + service.duration_minutes * 60 * 1000);
  if (start <= new Date()) {
    return res.status(400).json({ error: 'Start time must be in the future' });
  }
  if (!withinOpeningHours(start, end)) {
    return res.status(400).json({ error: 'Appointment must be between 09:00 and 20:00 (Tashkent time)' });
  }

  try {
    await pool.query(
      `UPDATE appointments
       SET staff_id = $1, start_time = $2, end_time = $3, notes = COALESCE($4, notes)
       WHERE id = $5`,
      [staffId, start, end, req.body.notes === undefined ? null : req.body.notes, appointment.id]
    );
    res.status(200).json(await getAppointmentDetails(appointment.id));
  } catch (err) {
    if (err.code === '23P01') {
      return res.status(409).json({ error: 'This time slot is already booked. Please choose another time.' });
    }
    throw err;
  }
});

// PATCH /api/appointments/:id/cancel - cancel (owner or admin)
router.patch('/:id/cancel', idRule, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const appointment = await findAccessibleAppointment(req.params.id, req.user);
  if (!appointment) {
    return res.status(404).json({ error: 'Appointment not found' });
  }
  if (!ACTIVE_STATUSES.includes(appointment.status)) {
    return res.status(409).json({ error: `A ${appointment.status} appointment cannot be cancelled` });
  }

  await pool.query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [appointment.id]);
  res.status(200).json(await getAppointmentDetails(appointment.id));
});

// PATCH /api/appointments/:id/status - change status (admin)
router.patch('/:id/status', requireAdmin, statusRules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  try {
    const result = await pool.query(
      'UPDATE appointments SET status = $1 WHERE id = $2 RETURNING id',
      [req.body.status, req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Appointment not found' });
    }
    res.status(200).json(await getAppointmentDetails(req.params.id));
  } catch (err) {
    // Re-activating a cancelled booking whose slot has since been taken
    if (err.code === '23P01') {
      return res.status(409).json({ error: 'This time slot has been booked by someone else' });
    }
    throw err;
  }
});

// DELETE /api/appointments/:id - delete permanently (admin)
router.delete('/:id', requireAdmin, idRule, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return sendValidationErrors(res, errors);

  const result = await pool.query('DELETE FROM appointments WHERE id = $1 RETURNING id', [req.params.id]);
  if (result.rows.length === 0) {
    return res.status(404).json({ error: 'Appointment not found' });
  }
  res.status(204).send();
});

module.exports = router;
