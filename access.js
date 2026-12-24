'use strict';

// A presentation screen only. The static files on GitHub Pages are public.
function requestDemoAccess(openDemo) {
  const key = 'flyrock:preview:v1';
  const digest = '20bae3c24f869d2509385283e903c083f150bb3bfedd4aa85f484f75d808e2c9';
  const unlock = () => {
    document.documentElement.classList.remove('demo-locked');
    openDemo();
  };
  let allowed = false;
  try { allowed = sessionStorage.getItem(key) === 'open'; } catch { /* Storage is optional. */ }
  if (allowed) return unlock();

  const gate = document.createElement('section');
  gate.className = 'access';
  gate.setAttribute('aria-labelledby', 'access-title');
  gate.innerHTML = `
    <img class="access-brand" src="assets/logo-light.svg" alt="FLYROCK">
    <img class="access-rock" src="assets/footer-rock.webp" alt="">
    <form class="access-form" novalidate>
      <h1 id="access-title">Просмотр демо</h1>
      <div class="access-field">
        <input id="access-password" type="password" placeholder="Пароль" aria-label="Пароль"
          autocomplete="current-password" aria-describedby="access-error" required>
        <button type="button" class="access-eye" aria-label="Показать пароль" aria-pressed="false">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/>
            <circle cx="12" cy="12" r="3.1"/>
            <path class="access-slash" d="M4 4L20 20"/>
          </svg>
        </button>
      </div>
      <button type="submit" class="pill access-open">Открыть<img src="assets/button-next-white.svg" alt=""></button>
      <p id="access-error" role="alert"></p>
    </form>`;
  document.body.append(gate);
  setupButtons();
  const form = gate.querySelector('form');
  const field = gate.querySelector('input');
  const eye = gate.querySelector('.access-eye');
  const error = gate.querySelector('[role="alert"]');
  const showError = message => {
    error.textContent = message;
    field.setAttribute('aria-invalid', 'true');
    field.select();
  };
  eye.addEventListener('click', () => {
    const show = field.type === 'password';
    field.type = show ? 'text' : 'password';
    eye.setAttribute('aria-pressed', String(show));
    field.focus();
  });
  field.addEventListener('input', () => {
    field.removeAttribute('aria-invalid');
    error.textContent = '';
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!field.value) return showError('Введите пароль');
    if (!window.crypto?.subtle) return showError('Откройте демо по ссылке HTTPS');
    const bytes = new TextEncoder().encode('flyrock-demo:v1:' + field.value);
    const sum = await crypto.subtle.digest('SHA-256', bytes);
    if (!gate.isConnected) return;
    const hex = Array.from(new Uint8Array(sum), n => n.toString(16).padStart(2, '0')).join('');
    if (hex !== digest) return showError('Неверный пароль. Попробуйте ещё раз');
    try { sessionStorage.setItem(key, 'open'); } catch { /* Continue without storage. */ }
    form.reset();
    gate.remove();
    unlock();
  });
  field.focus({preventScroll: true});
}
