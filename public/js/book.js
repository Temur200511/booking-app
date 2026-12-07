// Booking page: service -> staff -> date -> free slot -> confirm

const form = document.getElementById('booking-form');
const serviceSelect = document.getElementById('service');
const staffSelect = document.getElementById('staff');
const dateInput = document.getElementById('date');
const slotsBox = document.getElementById('slots');
const notesInput = document.getElementById('notes');
const bookBtn = document.getElementById('book-btn');
const pageAlert = document.getElementById('page-alert');

let services = [];
let selectedSlot = null; // { start, label }

// Today's date in Tashkent (YYYY-MM-DD), and a date N days later
function tashkentToday(addDays = 0) {
  const ms = Date.now() + 5 * 60 * 60 * 1000 + addDays * 24 * 60 * 60 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

function updateSummary() {
  const service = services.find((s) => s.id === Number(serviceSelect.value));
  const staffOption = staffSelect.selectedOptions[0];

  document.getElementById('sum-service').textContent = service ? service.name : '–';
  document.getElementById('sum-staff').textContent = staffSelect.value && staffOption ? staffOption.textContent : '–';
  document.getElementById('sum-time').textContent = selectedSlot ? formatDateTime(selectedSlot.start) : '–';
  document.getElementById('sum-duration').textContent = service ? `${service.duration_minutes} minutes` : '–';
  document.getElementById('sum-price').textContent = service ? formatPrice(service.price) : '–';

  bookBtn.disabled = !(service && staffSelect.value && selectedSlot);
}

async function loadServices() {
  services = await api.get('/api/services');
  serviceSelect.innerHTML =
    '<option value="">Choose a service...</option>' +
    services
      .map((s) => `<option value="${Number(s.id)}">${escapeHtml(s.name)} &middot; ${escapeHtml(formatPrice(s.price))}</option>`)
      .join('');

  // Preselect from ?service_id= (link from the home page)
  const preselected = new URLSearchParams(window.location.search).get('service_id');
  if (preselected && services.some((s) => s.id === Number(preselected))) {
    serviceSelect.value = preselected;
    await loadStaff();
  }
}

async function loadStaff() {
  selectedSlot = null;
  staffSelect.innerHTML = '<option value="">Loading...</option>';
  staffSelect.disabled = true;

  if (!serviceSelect.value) {
    staffSelect.innerHTML = '<option value="">Choose a service first</option>';
    resetSlots();
    updateSummary();
    return;
  }

  const staff = await api.get(`/api/staff?service_id=${Number(serviceSelect.value)}`);
  if (staff.length === 0) {
    staffSelect.innerHTML = '<option value="">No staff available for this service</option>';
  } else {
    staffSelect.innerHTML =
      '<option value="">Choose a staff member...</option>' +
      staff
        .map((m) => `<option value="${Number(m.id)}">${escapeHtml(m.full_name)}${m.specialty ? ' (' + escapeHtml(m.specialty) + ')' : ''}</option>`)
        .join('');
    staffSelect.disabled = false;
  }
  resetSlots();
  updateSummary();
}

function resetSlots(message = 'Choose a service, staff member and date to see free times.') {
  selectedSlot = null;
  slotsBox.innerHTML = `<span class="text-muted small">${escapeHtml(message)}</span>`;
}

async function loadSlots() {
  selectedSlot = null;
  updateSummary();
  if (!serviceSelect.value || !staffSelect.value || !dateInput.value) {
    resetSlots();
    return;
  }

  slotsBox.innerHTML = '<span class="text-muted small">Loading free times...</span>';
  try {
    const params = new URLSearchParams({
      staff_id: staffSelect.value,
      service_id: serviceSelect.value,
      date: dateInput.value,
    });
    const data = await api.get(`/api/appointments/availability?${params}`);

    if (data.slots.length === 0) {
      resetSlots('No free times on this day. Please choose another date.');
      return;
    }

    slotsBox.innerHTML = data.slots
      .map(
        (slot) =>
          `<button type="button" class="btn btn-outline-primary slot-btn" data-start="${escapeHtml(slot.start)}" data-label="${escapeHtml(slot.label)}">${escapeHtml(slot.label)}</button>`
      )
      .join('');
  } catch (err) {
    resetSlots(err.message);
  }
}

// Clicking a time slot selects it
slotsBox.addEventListener('click', (event) => {
  const button = event.target.closest('.slot-btn');
  if (!button) return;
  slotsBox.querySelectorAll('.slot-btn').forEach((b) => {
    b.classList.remove('btn-primary');
    b.classList.add('btn-outline-primary');
  });
  button.classList.remove('btn-outline-primary');
  button.classList.add('btn-primary');
  selectedSlot = { start: button.dataset.start, label: button.dataset.label };
  updateSummary();
});

serviceSelect.addEventListener('change', () => loadStaff().catch((err) => showAlert(pageAlert, err.message)));
staffSelect.addEventListener('change', loadSlots);
dateInput.addEventListener('change', loadSlots);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearAlert(pageAlert);
  if (!selectedSlot) return;

  bookBtn.disabled = true;
  try {
    const appointment = await api.post('/api/appointments', {
      service_id: Number(serviceSelect.value),
      staff_id: Number(staffSelect.value),
      start_time: selectedSlot.start,
      notes: notesInput.value.trim() || null,
    });
    showAlert(
      pageAlert,
      `Booked! ${appointment.service_name} with ${appointment.staff_name} on ${formatDateTime(appointment.start_time)}. See it under "My appointments".`,
      'success'
    );
    notesInput.value = '';
    await loadSlots(); // the booked time disappears from the list
  } catch (err) {
    showAlert(pageAlert, err.message);
    if (err.status === 409) await loadSlots(); // someone else took the slot: refresh
    updateSummary();
  }
});

async function init() {
  const user = await userReady;
  if (!user) {
    document.getElementById('login-link').href = `/login.html?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    document.getElementById('login-required').classList.remove('d-none');
    return;
  }

  form.classList.remove('d-none');
  dateInput.min = tashkentToday();
  dateInput.max = tashkentToday(60);
  dateInput.value = tashkentToday(1); // default: tomorrow

  try {
    await loadServices();
    await loadSlots();
  } catch (err) {
    showAlert(pageAlert, 'Could not load booking data. Please try again later.');
  }
}

init();
