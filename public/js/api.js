// Shared helpers used by every page

// Wrapper around fetch for the JSON API. The JWT cookie is sent automatically
// (same origin). Throws an Error with a readable message when the response is not OK.
const api = {
  async request(method, url, body) {
    const options = { method, headers: {}, credentials: 'same-origin' };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    const response = await fetch(url, options);

    let data = null;
    if (response.status !== 204) {
      try {
        data = await response.json();
      } catch {
        data = null;
      }
    }

    if (!response.ok) {
      let message = `Request failed (${response.status})`;
      if (data && data.error) message = data.error;
      else if (data && data.errors) message = data.errors.map((e) => e.message).join('. ');
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return data;
  },
  get(url) { return this.request('GET', url); },
  post(url, body) { return this.request('POST', url, body); },
  put(url, body) { return this.request('PUT', url, body); },
  patch(url, body) { return this.request('PATCH', url, body); },
  del(url) { return this.request('DELETE', url); },
};

// Escapes text before it is inserted into HTML (prevents XSS)
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPrice(price) {
  return `${Number(price).toLocaleString('en-US')} UZS`;
}

// Shows times in Tashkent time regardless of the visitor's computer settings
function formatDateTime(iso) {
  return new Date(iso).toLocaleString('en-GB', {
    timeZone: 'Asia/Tashkent',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function showAlert(container, message, type = 'danger') {
  container.innerHTML = `<div class="alert alert-${type}" role="alert">${escapeHtml(message)}</div>`;
}

function clearAlert(container) {
  container.innerHTML = '';
}
