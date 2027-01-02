try {
  if (window.localStorage && window.localStorage.getItem('axonweft:lastOpenFolder')) {
    var el = document.getElementById('axonweft-boot-shell');
    if (el) el.setAttribute('data-boot-mode', 'workspace');
  }
} catch (_err) {
  // Ignore unavailable storage during initial boot
}
