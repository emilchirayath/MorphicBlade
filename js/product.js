const productId = document.body.dataset.product;
const addBtn = document.getElementById('detail-add-bag-btn');

// Cross-document FLIP entrance from products.html
(function runProductEntrance() {
  const raw = sessionStorage.getItem('mb-product-transition');
  if (!raw) return;
  sessionStorage.removeItem('mb-product-transition');

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (_) {
    return;
  }
  if (!payload || payload.id !== productId) return;
  if (Date.now() - (payload.ts || 0) > 4000) return;

  const targetImg = document.querySelector('#product-gallery img');
  const panel = document.querySelector('.product-detail-panel');
  if (!targetImg || !payload.rect) return;

  const start = () => {
    const endRect = targetImg.getBoundingClientRect();
    if (endRect.width === 0 || endRect.height === 0) return;

    const clone = document.createElement('img');
    clone.src = payload.src || targetImg.currentSrc || targetImg.src;
    clone.alt = '';
    clone.className = 'product-flip-clone';
    clone.style.left = `${payload.rect.left}px`;
    clone.style.top = `${payload.rect.top}px`;
    clone.style.width = `${payload.rect.width}px`;
    clone.style.height = `${payload.rect.height}px`;

    targetImg.style.visibility = 'hidden';
    if (panel) panel.classList.add('is-entering');
    document.body.appendChild(clone);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        clone.style.left = `${endRect.left}px`;
        clone.style.top = `${endRect.top}px`;
        clone.style.width = `${endRect.width}px`;
        clone.style.height = `${endRect.height}px`;
      });
    });

    const finish = () => {
      targetImg.style.visibility = '';
      if (panel) panel.classList.remove('is-entering');
      clone.remove();
    };

    clone.addEventListener('transitionend', finish, { once: true });
    setTimeout(finish, 600);
  };

  if (targetImg.complete) {
    requestAnimationFrame(start);
  } else {
    targetImg.addEventListener('load', start, { once: true });
  }
})();

addBtn?.addEventListener('click', () => {
  if (!productId) return;

  if (typeof window.addToBag === 'function') {
    window.addToBag(productId);
  }

  const headerBagBtn =
    document.querySelector('.shared-bag-btn') ||
    document.querySelector('[data-open-bag]') ||
    document.querySelector('#bag-btn, #open-bag-btn') ||
    Array.from(document.querySelectorAll('header button, header a')).find(
      el => el.textContent.trim().toUpperCase() === 'BAG'
    );

  if (typeof window.openBag === 'function') {
    window.openBag();
  } else if (typeof openBagDrawer === 'function') {
    openBagDrawer();
  } else {
    headerBagBtn?.click();
  }
});
