/*
  Shared dark/light mode toggle.
  Pairs with the anti-flash inline snippet in each page's <head>, which
  sets data-theme="dark" on <html> BEFORE first paint if that was the last
  saved choice (avoiding a flash of the light theme on load).
  This file wires up the visible toggle control once the DOM is ready:
  looks for a #theme-toggle button, updates its sun/moon icon, and
  persists the choice to localStorage so it carries across every page.
*/
(function () {
  var KEY = 'obtlp-theme';

  function applyIcons(theme) {
    var btn = document.getElementById('theme-toggle');
    if (!btn) return;
    var moon = btn.querySelector('.theme-icon-moon');
    var sun = btn.querySelector('.theme-icon-sun');
    if (moon) moon.style.display = theme === 'dark' ? 'none' : 'block';
    if (sun) sun.style.display = theme === 'dark' ? 'block' : 'none';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    applyIcons(theme);
  }

  document.addEventListener('DOMContentLoaded', function () {
    var saved = localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
    applyTheme(saved); // reconcile icon state; attribute was likely already set pre-paint

    var btn = document.getElementById('theme-toggle');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      localStorage.setItem(KEY, next);
      applyTheme(next);
    });
  });
})();

// Show / hide password: an eye button inside every password field, so
// people can check what they typed (e.g. on sign-in).
(function () {
  const EYE = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-6.5 0-10-7-10-7a18.5 18.5 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="2" y1="2" x2="22" y2="22"/></svg>';

  function addToggle(input) {
    if (input.dataset.pwToggle) return;
    input.dataset.pwToggle = '1';
    let box = input.parentElement;
    if (!box.classList.contains('input-with-icon') && !box.classList.contains('pw-wrap')) {
      box = document.createElement('span');
      box.className = 'pw-wrap';
      input.parentElement.insertBefore(box, input);
      box.appendChild(input);
    }
    box.classList.add('has-pw-toggle');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pw-toggle';
    btn.setAttribute('aria-label', 'Show password');
    btn.setAttribute('aria-pressed', 'false');
    btn.title = 'Show password';
    btn.innerHTML = EYE;
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.innerHTML = show ? EYE_OFF : EYE;
      const label = show ? 'Hide password' : 'Show password';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('aria-pressed', String(show));
      btn.title = label;
      input.focus();
    });
    box.appendChild(btn);
  }

  function scan(root) {
    (root.querySelectorAll ? root.querySelectorAll('input[type="password"]') : []).forEach(addToggle);
  }
  function start() {
    scan(document);
    // Fields added later (e.g. forms built by a page's script).
    new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach((n) => {
      if (n.nodeType !== 1) return;
      if (n.matches && n.matches('input[type="password"]')) addToggle(n);
      else scan(n);
    }))).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
