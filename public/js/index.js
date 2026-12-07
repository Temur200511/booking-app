// Home page: show active services as cards

async function loadServices() {
  const list = document.getElementById('services-list');
  const alertBox = document.getElementById('services-alert');

  try {
    const services = await api.get('/api/services');
    if (services.length === 0) {
      list.innerHTML = '<p class="text-muted">No services available yet.</p>';
      return;
    }

    list.innerHTML = services
      .map(
        (s) => `
        <div class="col-sm-6 col-lg-3">
          <div class="card h-100 shadow-sm">
            <div class="card-body d-flex flex-column">
              <h3 class="h5 card-title">${escapeHtml(s.name)}</h3>
              <p class="card-text text-muted flex-grow-1">${escapeHtml(s.description || '')}</p>
              <p class="mb-1 fw-semibold">${escapeHtml(formatPrice(s.price))}</p>
              <p class="small text-muted">${Number(s.duration_minutes)} minutes</p>
              <a class="btn btn-primary mt-auto" href="/book.html?service_id=${Number(s.id)}">Book</a>
            </div>
          </div>
        </div>`
      )
      .join('');
  } catch {
    showAlert(alertBox, 'Could not load services. Please try again later.');
  }
}

loadServices();
