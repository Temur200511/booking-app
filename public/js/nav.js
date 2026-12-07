// Navigation bar: shows links depending on who is logged in.
// Elements use data-show="guest" | "user" | "admin".

let currentUser = null;

async function loadCurrentUser() {
  try {
    const data = await api.get('/api/auth/me');
    currentUser = data.user;
  } catch {
    currentUser = null; // 401 = not logged in
  }

  document.querySelectorAll('[data-show="guest"]').forEach((el) => {
    el.classList.toggle('d-none', Boolean(currentUser));
  });
  document.querySelectorAll('[data-show="user"]').forEach((el) => {
    el.classList.toggle('d-none', !currentUser);
  });
  document.querySelectorAll('[data-show="admin"]').forEach((el) => {
    el.classList.toggle('d-none', !currentUser || currentUser.role !== 'admin');
  });

  const nameEl = document.getElementById('nav-user-name');
  if (nameEl && currentUser) nameEl.textContent = currentUser.full_name;

  return currentUser;
}

document.addEventListener('click', async (event) => {
  if (event.target.closest('#logout-btn')) {
    event.preventDefault();
    try {
      await api.post('/api/auth/logout');
    } finally {
      window.location.href = '/';
    }
  }
});

// Pages can "await userReady" to know who is logged in before rendering
const userReady = loadCurrentUser();
