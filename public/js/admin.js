// Admin dashboard: appointments, services and staff management.
// Hiding this page from non-admins is cosmetic; the server enforces admin access (403).

const pageAlert = document.getElementById('page-alert');

const STATUS_OPTIONS = ['booked', 'confirmed', 'completed', 'cancelled'];

let adminAppointments = [];
let adminServices = [];
let adminStaff = [];

function activeBadge(isActive) {
  return isActive
    ? '<span class="badge bg-success">active</span>'
    : '<span class="badge bg-secondary">inactive</span>';
}

// =================== Appointments ===================
const appointmentsBody = document.getElementById('appointments-body');
const statusFilter = document.getElementById('status-filter');

async function loadAppointments() {
  adminAppointments = await api.get('/api/appointments');
  renderAppointments();
}

function renderAppointments() {
  const filter = statusFilter.value;
  const rows = adminAppointments.filter((a) => !filter || a.status === filter);

  appointmentsBody.innerHTML = rows.length
    ? rows
        .map(
          (a) => `
      <tr>
        <td>${escapeHtml(formatDateTime(a.start_time))}</td>
        <td>${escapeHtml(a.customer_name)}<div class="small text-muted">${escapeHtml(a.customer_email)}</div></td>
        <td>${escapeHtml(a.service_name)}</td>
        <td>${escapeHtml(a.staff_name)}</td>
        <td>${escapeHtml(formatPrice(a.price_at_booking))}</td>
        <td>
          <select class="form-select form-select-sm" data-action="status" data-id="${Number(a.id)}" aria-label="Status">
            ${STATUS_OPTIONS.map((s) => `<option value="${s}"${s === a.status ? ' selected' : ''}>${s}</option>`).join('')}
          </select>
        </td>
        <td><button class="btn btn-sm btn-outline-danger" data-action="delete" data-id="${Number(a.id)}">Delete</button></td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="7" class="text-muted">No appointments.</td></tr>';
}

statusFilter.addEventListener('change', renderAppointments);

// Change status from the dropdown
appointmentsBody.addEventListener('change', async (event) => {
  const select = event.target.closest('select[data-action="status"]');
  if (!select) return;
  const id = Number(select.dataset.id);
  const appointment = adminAppointments.find((a) => a.id === id);
  clearAlert(pageAlert);
  try {
    const updated = await api.patch(`/api/appointments/${id}/status`, { status: select.value });
    Object.assign(appointment, updated);
    showAlert(pageAlert, `Appointment status changed to "${updated.status}".`, 'success');
    renderAppointments();
  } catch (err) {
    showAlert(pageAlert, err.message);
    select.value = appointment.status; // revert the dropdown
  }
});

// Delete an appointment
appointmentsBody.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action="delete"]');
  if (!button) return;
  const id = Number(button.dataset.id);
  if (!window.confirm('Delete this appointment permanently?')) return;
  clearAlert(pageAlert);
  try {
    await api.del(`/api/appointments/${id}`);
    adminAppointments = adminAppointments.filter((a) => a.id !== id);
    showAlert(pageAlert, 'Appointment deleted.', 'success');
    renderAppointments();
  } catch (err) {
    showAlert(pageAlert, err.message);
  }
});

// =================== Services ===================
const servicesBody = document.getElementById('services-body');
const serviceModal = new bootstrap.Modal(document.getElementById('service-modal'));
const serviceForm = document.getElementById('service-form');
const serviceFormAlert = document.getElementById('service-form-alert');

async function loadServices() {
  adminServices = await api.get('/api/services/admin/all');
  servicesBody.innerHTML = adminServices.length
    ? adminServices
        .map(
          (s) => `
      <tr>
        <td>${escapeHtml(s.name)}<div class="small text-muted">${escapeHtml(s.description || '')}</div></td>
        <td>${Number(s.duration_minutes)} min</td>
        <td>${escapeHtml(formatPrice(s.price))}</td>
        <td>${activeBadge(s.is_active)}</td>
        <td class="text-nowrap">
          <button class="btn btn-sm btn-outline-primary me-1" data-action="edit" data-id="${Number(s.id)}">Edit</button>
          <button class="btn btn-sm btn-outline-danger" data-action="delete" data-id="${Number(s.id)}">Delete</button>
        </td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="text-muted">No services yet.</td></tr>';
}

function openServiceForm(service) {
  serviceForm.classList.remove('was-validated');
  clearAlert(serviceFormAlert);
  serviceForm.dataset.id = service ? service.id : '';
  document.getElementById('service-modal-title').textContent = service ? 'Edit service' : 'Add service';
  document.getElementById('service-name').value = service ? service.name : '';
  document.getElementById('service-description').value = service ? service.description || '' : '';
  document.getElementById('service-duration').value = service ? service.duration_minutes : 30;
  document.getElementById('service-price').value = service ? Number(service.price) : '';
  document.getElementById('service-active').checked = service ? service.is_active : true;
  serviceModal.show();
}

document.getElementById('add-service-btn').addEventListener('click', () => openServiceForm(null));

servicesBody.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const id = Number(button.dataset.id);
  const service = adminServices.find((s) => s.id === id);

  if (button.dataset.action === 'edit') openServiceForm(service);

  if (button.dataset.action === 'delete') {
    if (!window.confirm(`Delete the service "${service.name}"?`)) return;
    clearAlert(pageAlert);
    try {
      await api.del(`/api/services/${id}`);
      showAlert(pageAlert, 'Service deleted.', 'success');
      await Promise.all([loadServices(), loadStaff()]);
    } catch (err) {
      showAlert(pageAlert, err.message); // e.g. 409: has appointments, deactivate instead
    }
  }
});

serviceForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearAlert(serviceFormAlert);
  if (!serviceForm.checkValidity()) {
    serviceForm.classList.add('was-validated');
    return;
  }

  const body = {
    name: document.getElementById('service-name').value.trim(),
    description: document.getElementById('service-description').value.trim() || null,
    duration_minutes: Number(document.getElementById('service-duration').value),
    price: Number(document.getElementById('service-price').value),
    is_active: document.getElementById('service-active').checked,
  };

  try {
    const id = serviceForm.dataset.id;
    if (id) await api.put(`/api/services/${Number(id)}`, body);
    else await api.post('/api/services', body);
    serviceModal.hide();
    showAlert(pageAlert, 'Service saved.', 'success');
    await Promise.all([loadServices(), loadStaff()]);
  } catch (err) {
    showAlert(serviceFormAlert, err.message);
  }
});

// =================== Staff ===================
const staffBody = document.getElementById('staff-body');
const staffModal = new bootstrap.Modal(document.getElementById('staff-modal'));
const staffForm = document.getElementById('staff-form');
const staffFormAlert = document.getElementById('staff-form-alert');

async function loadStaff() {
  adminStaff = await api.get('/api/staff/admin/all');
  staffBody.innerHTML = adminStaff.length
    ? adminStaff
        .map(
          (m) => `
      <tr>
        <td>${escapeHtml(m.full_name)}</td>
        <td>${escapeHtml(m.specialty || '')}</td>
        <td class="small">${m.services.map((s) => escapeHtml(s.name)).join(', ') || '<span class="text-muted">none</span>'}</td>
        <td>${activeBadge(m.is_active)}</td>
        <td class="text-nowrap">
          <button class="btn btn-sm btn-outline-primary me-1" data-action="edit" data-id="${Number(m.id)}">Edit</button>
          <button class="btn btn-sm btn-outline-danger" data-action="delete" data-id="${Number(m.id)}">Delete</button>
        </td>
      </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="text-muted">No staff yet.</td></tr>';
}

function openStaffForm(member) {
  staffForm.classList.remove('was-validated');
  clearAlert(staffFormAlert);
  staffForm.dataset.id = member ? member.id : '';
  document.getElementById('staff-modal-title').textContent = member ? 'Edit staff member' : 'Add staff member';
  document.getElementById('staff-name').value = member ? member.full_name : '';
  document.getElementById('staff-specialty').value = member ? member.specialty || '' : '';
  document.getElementById('staff-active').checked = member ? member.is_active : true;

  const linked = new Set(member ? member.services.map((s) => s.id) : []);
  document.getElementById('staff-services-checkboxes').innerHTML = adminServices
    .map(
      (s) => `
      <div class="form-check">
        <input class="form-check-input" type="checkbox" id="svc-${Number(s.id)}" value="${Number(s.id)}"${linked.has(s.id) ? ' checked' : ''}>
        <label class="form-check-label" for="svc-${Number(s.id)}">${escapeHtml(s.name)}${s.is_active ? '' : ' <span class="text-muted small">(inactive)</span>'}</label>
      </div>`
    )
    .join('');
  staffModal.show();
}

document.getElementById('add-staff-btn').addEventListener('click', () => openStaffForm(null));

staffBody.addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const id = Number(button.dataset.id);
  const member = adminStaff.find((m) => m.id === id);

  if (button.dataset.action === 'edit') openStaffForm(member);

  if (button.dataset.action === 'delete') {
    if (!window.confirm(`Delete ${member.full_name}?`)) return;
    clearAlert(pageAlert);
    try {
      await api.del(`/api/staff/${id}`);
      showAlert(pageAlert, 'Staff member deleted.', 'success');
      await loadStaff();
    } catch (err) {
      showAlert(pageAlert, err.message); // e.g. 409: has appointments, deactivate instead
    }
  }
});

staffForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearAlert(staffFormAlert);
  if (!staffForm.checkValidity()) {
    staffForm.classList.add('was-validated');
    return;
  }

  const serviceIds = [...document.querySelectorAll('#staff-services-checkboxes input:checked')].map((c) => Number(c.value));
  const body = {
    full_name: document.getElementById('staff-name').value.trim(),
    specialty: document.getElementById('staff-specialty').value.trim() || null,
    is_active: document.getElementById('staff-active').checked,
    service_ids: serviceIds,
  };

  try {
    const id = staffForm.dataset.id;
    if (id) await api.put(`/api/staff/${Number(id)}`, body);
    else await api.post('/api/staff', body);
    staffModal.hide();
    showAlert(pageAlert, 'Staff member saved.', 'success');
    await loadStaff();
  } catch (err) {
    showAlert(staffFormAlert, err.message);
  }
});

// =================== Start ===================
async function init() {
  const user = await userReady;
  if (!user) {
    window.location.href = `/login.html?next=${encodeURIComponent('/admin.html')}`;
    return;
  }
  if (user.role !== 'admin') {
    showAlert(pageAlert, 'Admin access required.');
    return;
  }

  document.getElementById('admin-content').classList.remove('d-none');
  try {
    await Promise.all([loadAppointments(), loadServices()]);
    await loadStaff(); // after services, so the checkbox list is ready
  } catch (err) {
    showAlert(pageAlert, err.message);
  }
}

init();
