// AnyPC Enterprise - Landing Page Interactive Logic

function switchTab(mode) {
  const btnClient = document.getElementById('tabBtnClient');
  const btnHost = document.getElementById('tabBtnHost');
  const tabClient = document.getElementById('tabClient');
  const tabHost = document.getElementById('tabHost');

  if (mode === 'client') {
    btnClient.classList.add('active');
    btnHost.classList.remove('active');
    tabClient.style.display = 'block';
    tabHost.style.display = 'none';
  } else {
    btnHost.classList.add('active');
    btnClient.classList.remove('active');
    tabHost.style.display = 'block';
    tabClient.style.display = 'none';
  }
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
