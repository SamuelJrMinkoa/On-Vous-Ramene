(function () {
  document.querySelectorAll('input[type="password"]').forEach((input) => {
    if (input.dataset.visibilityReady === 'true') return;
    input.dataset.visibilityReady = 'true';

    const control = document.createElement('span');
    control.className = 'password-control';
    input.parentNode.insertBefore(control, input);
    control.appendChild(input);

    const toggle = document.createElement('button');
    toggle.className = 'password-visibility-toggle';
    toggle.type = 'button';
    toggle.setAttribute('aria-label', 'Afficher le mot de passe');
    toggle.setAttribute('aria-pressed', 'false');
    toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="password-eye-slash" d="M4 4 20 20"/></svg>';
    toggle.addEventListener('click', () => {
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      toggle.setAttribute('aria-label', visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
      toggle.setAttribute('aria-pressed', String(visible));
      control.classList.toggle('is-visible', visible);
      input.focus({ preventScroll: true });
    });
    control.appendChild(toggle);
  });
})();
