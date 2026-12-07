// Login and registration forms (client-side validation + API calls).
// Client-side checks are for user convenience only; the server validates everything again.

// Only allow redirects to paths on this site (prevents open-redirect attacks)
function safeNextUrl() {
  const next = new URLSearchParams(window.location.search).get('next');
  if (next && next.startsWith('/') && !next.startsWith('//')) return next;
  return null;
}

function redirectAfterLogin(user) {
  window.location.href = safeNextUrl() || (user.role === 'admin' ? '/admin.html' : '/book.html');
}

// ---------- Login ----------
const loginForm = document.getElementById('login-form');
if (loginForm) {
  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const alertBox = document.getElementById('form-alert');
    clearAlert(alertBox);

    if (!loginForm.checkValidity()) {
      loginForm.classList.add('was-validated');
      return;
    }

    const button = loginForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const data = await api.post('/api/auth/login', {
        email: loginForm.elements.email.value.trim(),
        password: loginForm.elements.password.value,
      });
      redirectAfterLogin(data.user);
    } catch (err) {
      showAlert(alertBox, err.message);
      button.disabled = false;
    }
  });
}

// ---------- Register ----------
const registerForm = document.getElementById('register-form');
if (registerForm) {
  const password = registerForm.elements.password;
  const confirm = registerForm.elements.confirm_password;

  // Live check that both passwords match
  function checkPasswordsMatch() {
    confirm.setCustomValidity(confirm.value === password.value ? '' : 'Passwords do not match');
  }
  password.addEventListener('input', checkPasswordsMatch);
  confirm.addEventListener('input', checkPasswordsMatch);

  registerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const alertBox = document.getElementById('form-alert');
    clearAlert(alertBox);
    checkPasswordsMatch();

    if (!registerForm.checkValidity()) {
      registerForm.classList.add('was-validated');
      return;
    }

    const button = registerForm.querySelector('button[type="submit"]');
    button.disabled = true;

    const email = registerForm.elements.email.value.trim();
    try {
      await api.post('/api/auth/register', {
        full_name: registerForm.elements.full_name.value.trim(),
        email,
        phone: registerForm.elements.phone.value.trim() || null,
        password: password.value,
      });
      // Log the new user in straight away
      const data = await api.post('/api/auth/login', { email, password: password.value });
      redirectAfterLogin(data.user);
    } catch (err) {
      showAlert(alertBox, err.message);
      button.disabled = false;
    }
  });
}
