document.addEventListener('error', event => {
  const image = event.target;
  if (!(image instanceof HTMLImageElement) || image.dataset.fallbackApplied === 'true') return;

  image.dataset.fallbackApplied = 'true';
  image.src = '/directory-placeholder.svg';
  image.alt = 'Illustration placeholder only; the original photograph could not be loaded.';
  const label = document.createElement('span');
  label.className = 'image-fallback-label';
  label.setAttribute('role', 'status');
  label.setAttribute('aria-live', 'polite');
  label.textContent = 'Illustration placeholder only · photograph unavailable.';
  image.parentElement?.append(label);
}, true);
