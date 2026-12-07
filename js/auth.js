const PASSWORD_HASH = '3f17df7cd2a4cd35ae60e9583ab4ff35094961addea908d5f68dc3a1945873ac';
const STORAGE_KEY = 'meetmind_unlock_hash';

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isUnlocked() {
  return (
    localStorage.getItem(STORAGE_KEY) === PASSWORD_HASH ||
    sessionStorage.getItem(STORAGE_KEY) === PASSWORD_HASH
  );
}

export function lockApp() {
  localStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(STORAGE_KEY);
  const lockScreen = document.getElementById('lockScreen');
  const appShell = document.getElementById('appShell');
  if (appShell) appShell.style.display = 'none';
  if (lockScreen) {
    lockScreen.style.display = 'flex';
    const input = document.getElementById('lockPasswordInput');
    if (input) {
      input.value = '';
      input.focus();
    }
  }
}

export function initAuth(onUnlockSuccess) {
  const lockScreen = document.getElementById('lockScreen');
  const appShell = document.getElementById('appShell');
  const form = document.getElementById('lockForm');
  const input = document.getElementById('lockPasswordInput');
  const rememberCheck = document.getElementById('lockRemember');
  const errorEl = document.getElementById('lockError');

  const showApp = () => {
    if (lockScreen) lockScreen.style.display = 'none';
    if (appShell) appShell.style.display = 'flex';
    onUnlockSuccess?.();
  };

  if (isUnlocked()) {
    showApp();
  } else {
    if (appShell) appShell.style.display = 'none';
    if (lockScreen) lockScreen.style.display = 'flex';
    input?.focus();
  }

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = input.value;
    if (!pass) return;

    const hash = await sha256Hex(pass);
    if (hash === PASSWORD_HASH) {
      errorEl.style.display = 'none';
      if (rememberCheck?.checked) {
        localStorage.setItem(STORAGE_KEY, PASSWORD_HASH);
      } else {
        sessionStorage.setItem(STORAGE_KEY, PASSWORD_HASH);
      }
      showApp();
    } else {
      errorEl.style.display = 'block';
      input.select();
    }
  });
}
