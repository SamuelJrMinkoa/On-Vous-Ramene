document.querySelectorAll('[data-ovr-secret-eye]').forEach(button => {
  const input = document.getElementById(button.getAttribute('aria-controls'));
  if (!input || !input.form) return;
  const label = button.dataset.ovrEyeLabel || 'la réponse';
  const setVisible = visible => {
    input.type = visible ? 'text' : 'password';
    button.dataset.visible = String(visible);
    button.setAttribute('aria-label', (visible ? 'Masquer ' : 'Afficher ') + label);
    button.setAttribute('aria-pressed', String(visible));
  };
  button.addEventListener('pointerdown', (event) => {
    if (document.activeElement === input) event.preventDefault();
  });
  button.addEventListener('click', () => {
    const start = input.selectionStart, end = input.selectionEnd;
    setVisible(input.type === 'password');
    if (start !== null && end !== null) input.setSelectionRange(start, end);
  });
  input.form.addEventListener('submit', () => setVisible(false), {capture:true});
  new MutationObserver(() => { if (input.form.hidden) setVisible(false); })
    .observe(input.form, {attributes:true,attributeFilter:['hidden']});
  setVisible(false);
  button.hidden = false;
});
