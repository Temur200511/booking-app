// "My appointments" page: list, cancel and reschedule the customer's bookings

const pageAlert = document.getElementById('page-alert');
const upcomingList = document.getElementById('upcoming-list');
const pastList = document.getElementById('past-list');

const modalEl = document.getElementById('reschedule-modal');
const modal = new bootstrap.Modal(modalEl);
const rescheduleDate = document.getElementById('reschedule-date');
const rescheduleSlots = document.getElementById('reschedule-slots');
const rescheduleSave = document.getElementById('reschedule-save');
const rescheduleAlert = document.getElementById('reschedule-alert');

const ACTIVE_STATUSES = ['booked', 'confirmed'];
const STATUS_BADGE = {
  booked: 'bg-primary',
  confirmed: 'bg-success',
  completed: 'bg-secondary',
  cancelled: 'bg-danger',
};

let appointments = [];
let rescheduling = null;   // the appointment being rescheduled
let newSlotStart = null;   // chosen new start time (ISO string)

function tashkentToday(addDays = 0) {
  const ms = Date.now() + 5 * 60 * 60 * 1000 + addDays * 24 * 60 * 60 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

function renderItem(a, withActions) {
  const badge = STATUS_BADGE[a.status] || 'bg-secondary';
  const actions = withActions
    ? `<div class="mt-2 mt-md-0">
         <button class="btn btn-sm btn-outline-primary me-1" data-action="reschedule" data-id="${Number(a.id)}">Reschedule</button>
         <button class="btn btn-sm btn-outline-danger" data-action="cancel" data-id="${Number(a.id)}">Cancel</button>
       </div>`
    : '';
  return `
    <div class="list-group-item d-md-flex justify-content-between align-items-center">
      <div>
        <div class="fw-semibold">${escapeHtml(a.service_name)} with ${escapeHtml(a.staff_name)}
          <span class="badge ${badge} ms-1">${escapeHtml(a.status)}</span>
        </div>
        <div class="small text-muted">${escapeHtml(formatDateTime(a.start_time))} &middot; ${Number(a.duration_minutes)} min &middot; ${escapeHtml(formatPrice(a.price_at_booking))}</div>
        ${a.notes ? `<div class="small">Note: ${escapeHtml(a.notes)}</div>` : ''}
      </div>
      ${actions}
    </div>`;
}

async function loadAppointments() {
  clearAlert(pageAlert);
  try {
    appointments = await api.get('/api/appointments');
  } catch (err) {
    showAlert(pageAlert, err.message);
    return;
  }

  const now = new Date();
  const upcoming = appointments
    .filter((a) => ACTIVE_STATUSES.includes(a.status) && new Date(a.start_time) > now)
    .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
  const past = appointments.filter((a) => !upcoming.includes(a));

  upcomingList.innerHTML = upcoming.length
    ? upcoming.map((a) => renderItem(a, true)).join('')
    : '<div class="list-group-item text-muted">No upcoming appointments. <a href="/book.html">Book one now</a>.</div>';

  pastList.innerHTML = past.length
    ? past.map((a) => renderItem(a, false)).join('')
    : '<div class="list-group-item text-muted">Nothing here yet.</div>';
}

// ---------- Cancel and reschedule buttons ----------
upcomingList.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const id = Number(button.dataset.id);
  const appointment = appointments.find((a) => a.id === id);
  if (!appointment) return;

  if (button.dataset.action === 'cancel') {
    if (!window.confirm(`Cancel ${appointment.service_name} on ${formatDateTime(appointment.start_time)}?`)) return;
    button.disabled = true;
    try {
      await api.patch(`/api/appointments/${id}/cancel`);
      showAlert(pageAlert, 'Appointment cancelled.', 'success');
      await loadAppointments();
    } catch (err) {
      showAlert(pageAlert, err.message);
      button.disabled = false;
    }
  }

  if (button.dataset.action === 'reschedule') {
    openReschedule(appointment);
  }
});

// ---------- Reschedule dialog ----------
function openReschedule(appointment) {
  rescheduling = appointment;
  newSlotStart = null;
  rescheduleSave.disabled = true;
  clearAlert(rescheduleAlert);
  document.getElementById('reschedule-info').textContent =
    `${appointment.service_name} with ${appointment.staff_name}, currently ${formatDateTime(appointment.start_time)}`;
  rescheduleDate.min = tashkentToday();
  rescheduleDate.max = tashkentToday(60);
  rescheduleDate.value = tashkentToday(1);
  modal.show();
  loadRescheduleSlots();
}

async function loadRescheduleSlots() {
  newSlotStart = null;
  rescheduleSave.disabled = true;
  rescheduleSlots.innerHTML = '<span class="text-muted small">Loading free times...</span>';
  try {
    const params = new URLSearchParams({
      staff_id: rescheduling.staff_id,
      service_id: rescheduling.service_id,
      date: rescheduleDate.value,
    });
    const data = await api.get(`/api/appointments/availability?${params}`);
    rescheduleSlots.innerHTML = data.slots.length
      ? data.slots
          .map((s) => `<button type="button" class="btn btn-outline-primary slot-btn" data-start="${escapeHtml(s.start)}">${escapeHtml(s.label)}</button>`)
          .join('')
      : '<span class="text-muted small">No free times on this day.</span>';
  } catch (err) {
    rescheduleSlots.innerHTML = `<span class="text-danger small">${escapeHtml(err.message)}</span>`;
  }
}

rescheduleDate.addEventListener('change', loadRescheduleSlots);

rescheduleSlots.addEventListener('click', (event) => {
  const button = event.target.closest('.slot-btn');
  if (!button) return;
  rescheduleSlots.querySelectorAll('.slot-btn').forEach((b) => {
    b.classList.remove('btn-primary');
    b.classList.add('btn-outline-primary');
  });
  button.classList.remove('btn-outline-primary');
  button.classList.add('btn-primary');
  newSlotStart = button.dataset.start;
  rescheduleSave.disabled = false;
});

rescheduleSave.addEventListener('click', async () => {
  if (!rescheduling || !newSlotStart) return;
  rescheduleSave.disabled = true;
  try {
    await api.put(`/api/appointments/${Number(rescheduling.id)}`, { start_time: newSlotStart });
    modal.hide();
    showAlert(pageAlert, 'Appointment rescheduled.', 'success');
    await loadAppointments();
  } catch (err) {
    showAlert(rescheduleAlert, err.message);
    if (err.status === 409) await loadRescheduleSlots();
  }
});

// ---------- Start ----------
async function init() {
  const user = await userReady;
  if (!user) {
    window.location.href = `/login.html?next=${encodeURIComponent('/my-appointments.html')}`;
    return;
  }
  await loadAppointments();
}

init();
