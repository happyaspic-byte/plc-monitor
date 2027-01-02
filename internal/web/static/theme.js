// Apply the operator's override before the first paint, without inline script.
try {
  if (localStorage.getItem('plc-theme') === 'light') document.documentElement.dataset.theme = 'light';
} catch { /* Keep the document's dark default when storage is unavailable. */ }
