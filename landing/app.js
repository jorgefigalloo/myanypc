// AnyPC Enterprise - Landing Page Interactive Logic

function switchTab(mode) {
  const tabs = [
    { key: 'client', btn: document.getElementById('tabBtnClient'), panel: document.getElementById('tabClient') },
    { key: 'host', btn: document.getElementById('tabBtnHost'), panel: document.getElementById('tabHost') },
    { key: 'linux', btn: document.getElementById('tabBtnLinux'), panel: document.getElementById('tabLinux') },
    { key: 'macos', btn: document.getElementById('tabBtnMac'), panel: document.getElementById('tabMac') }
  ];

  tabs.forEach((t) => {
    const active = t.key === mode;
    if (t.btn) t.btn.classList.toggle('active', active);
    if (t.panel) t.panel.style.display = active ? 'block' : 'none';
  });
}

function copyInstallCmd(btn, cmd) {
  if (!cmd) return;
  const markCopied = () => {
    if (!btn) return;
    const prev = btn.textContent;
    btn.textContent = '✅ ¡Comando copiado!';
    setTimeout(() => { btn.textContent = prev; }, 2200);
  };
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(cmd).then(markCopied).catch(() => {});
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = cmd;
  ta.style.cssText = 'position:fixed; left:-9999px; opacity:0;';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); markCopied(); } catch (_) {}
  document.body.removeChild(ta);
}

document.addEventListener('DOMContentLoaded', () => {
  // 1. Copy SHA-256 Hash
  const btnCopySha = document.getElementById('btnCopySha');
  const shaCode = document.getElementById('shaCode');
  const copyShaText = document.getElementById('copyShaText');

  if (btnCopySha && shaCode) {
    btnCopySha.addEventListener('click', () => {
      const text = shaCode.textContent.trim();
      navigator.clipboard.writeText(text).then(() => {
        copyShaText.textContent = '¡Copiado!';
        btnCopySha.style.borderColor = '#10b981';
        btnCopySha.style.color = '#10b981';

        setTimeout(() => {
          copyShaText.textContent = 'Copiar';
          btnCopySha.style.borderColor = '';
          btnCopySha.style.color = '';
        }, 2500);
      });
    });
  }

  // 2. Navbar elevation on scroll
  const navbar = document.getElementById('navbar');
  window.addEventListener('scroll', () => {
    if (window.scrollY > 40) {
      navbar.style.boxShadow = '0 10px 30px rgba(0, 0, 0, 0.6)';
      navbar.style.background = 'rgba(7, 10, 19, 0.92)';
    } else {
      navbar.style.boxShadow = 'none';
      navbar.style.background = 'rgba(7, 10, 19, 0.75)';
    }
  });

  // 3. Dynamic micro-animation for mockup ping
  const pingBadge = document.querySelector('.ping-badge');
  if (pingBadge) {
    setInterval(() => {
      const ms = (1.5 + Math.random() * 0.9).toFixed(1);
      pingBadge.textContent = `${ms} ms`;
    }, 2000);
  }

  // 4. Download click feedback
  const downloadBtns = document.querySelectorAll('a[download]');
  downloadBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      console.log('[AnyPC Landing] Download triggered: ' + btn.getAttribute('href'));
    });
  });
});
