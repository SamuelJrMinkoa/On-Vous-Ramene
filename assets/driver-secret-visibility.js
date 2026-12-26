document.querySelectorAll('[data-ovr-secret-eye]').forEach(button => {
  const input = document.getElementById(button.getAttribute('aria-controls'));
  if (!input || !input.form) return;
  const setVisible = visible => {
    input.type = visible ? 'text' : 'password';
    button.dataset.visible = String(visible);
    button.setAttribute('aria-label', visible ? 'Masquer la réponse' : 'Afficher la réponse');
  };
  button.addEventListener('click', () => setVisible(input.type === 'password'));
  input.form.addEventListener('submit', () => setVisible(false), {capture:true});
  new MutationObserver(() => { if (input.form.hidden) setVisible(false); })
    .observe(input.form, {attributes:true,attributeFilter:['hidden']});
  button.hidden = false;
});
