function findProduct(productId) {
  if (Array.isArray(window.EYEWEAR_COLLECTION)) {
    const match = window.EYEWEAR_COLLECTION.find(p => p.id === productId);
    if (match) return match;
  }
  if (typeof EYEWEAR_COLLECTION !== 'undefined' && Array.isArray(EYEWEAR_COLLECTION)) {
    const match = EYEWEAR_COLLECTION.find(p => p.id === productId);
    if (match) return match;
  }
  const shopProducts = window.SHOP_DATA?.products;
  if (Array.isArray(shopProducts)) {
    return shopProducts.find(p => p.id === productId) || null;
  }
  return null;
}

function addToBag(productId, tintKey) {
  if (!productId) return;
  const prod = findProduct(productId);
  const defaultTint = Array.isArray(prod?.tints) ? prod.tints[0] : undefined;
  const resolvedTint = tintKey ?? defaultTint ?? 'default';

  const existing = store.bag.find(
    item => item && item.productId === productId && (item.tintKey ?? 'default') === resolvedTint
  );
  if (existing) existing.qty += 1;
  else store.bag.push({ productId, tintKey: resolvedTint, qty: 1 });

  persistBag();
  if (typeof showToast === 'function') {
    showToast(`${prod?.name || productId} Added`);
  }
}

const bagBackdrop = document.getElementById('bag-backdrop');
const bagDrawer = document.getElementById('bag-drawer');

function openBagDrawer() {
  renderBagDrawer();
  bagBackdrop?.classList.add('open');
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      bagDrawer?.classList.add('open');
    });
  });
}

function closeBagDrawer() {
  bagDrawer?.classList.remove('open');
  bagBackdrop?.classList.remove('open');
}

document.querySelectorAll('.shared-bag-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openBagDrawer();
  });
});

document.getElementById('bag-close-btn')?.addEventListener('click', closeBagDrawer);
bagBackdrop?.addEventListener('click', (e) => {
  if (e.target === bagBackdrop) closeBagDrawer();
});

function renderBagDrawer() {
  if (typeof submittingOrder !== 'undefined' && !submittingOrder && typeof paymentNotice === 'function') {
    paymentNotice('');
  }
  const container = document.getElementById('bag-items');
  const checkoutTotalEl = document.getElementById('checkout-btn-total');
  const checkoutBtn = document.getElementById('checkout-btn');
  if (!container) return;

  const bagItems = Array.isArray(store?.bag) ? store.bag.filter(Boolean) : [];

  const subtotal = bagItems.reduce((sum, item) => {
    const prod = findProduct(item.productId);
    const qty = Number.isFinite(Number(item.qty)) ? Number(item.qty) : 0;
    return sum + (prod && qty > 0 ? prod.price * qty : 0);
  }, 0);

  if (checkoutTotalEl) checkoutTotalEl.textContent = `${money(subtotal)}`;

  if (bagItems.length === 0) {
    if (checkoutBtn) checkoutBtn.disabled = true;
    container.innerHTML = `
      <div class="h-full flex items-center justify-center py-16">
        <p class="font-mono text-xs uppercase tracking-[0.2em] drawer-muted-text">BAG EMPTY</p>
      </div>
    `;
    return;
  }

  if (checkoutBtn) {
    checkoutBtn.disabled = typeof submittingOrder !== 'undefined' ? Boolean(submittingOrder) : false;
  }

  const tintMap = typeof LENS_TINTS !== 'undefined' && LENS_TINTS ? LENS_TINTS : {};

  container.innerHTML = bagItems.map((item, idx) => {
    const prod = findProduct(item.productId);
    const fallbackTintKey = Array.isArray(prod?.tints) ? prod.tints[0] : undefined;
    const tintObj = tintMap[item.tintKey] || (fallbackTintKey ? tintMap[fallbackTintKey] : null) || {};
    const unitPrice = Number.isFinite(Number(prod?.price)) ? Number(prod.price) : 0;
    const qty = Number.isFinite(Number(item.qty)) ? Math.max(1, Number(item.qty)) : 1;
    const itemTotal = unitPrice * qty;
    const label = prod?.name || item.productId || 'Item';
    const artwork = typeof renderEyewearArtwork === 'function' && prod
      ? renderEyewearArtwork(prod, tintObj, 'w-14 h-9')
      : `<img src="${escapeText(prod?.image || '/images/f1.png')}" alt="${escapeText(label)}" class="w-14 h-9 object-contain">`;

    return `
      <div class="grid grid-cols-[64px_1fr_auto] gap-3 items-start py-2">
        <div class="w-16 h-14 bg-steel-gray/25 rounded-[4px] flex items-center justify-center px-1">
          ${artwork}
        </div>

        <div class="space-y-2 min-w-0">
          <div class="font-mono text-xs leading-snug purple-text break-words">
            ${escapeText(label)}
          </div>

          <div class="font-mono text-xs">
            <span class="text-[#332A4A]">${money(unitPrice)}</span>
          </div>

          <div class="inline-flex items-center bg-steel-gray/25 rounded-[4px] font-mono text-xs purple-text">
            <button type="button" data-idx="${idx}" data-delta="-1" class="bag-qty-btn px-2.5 py-1.5 cursor-pointer">−</button>
            <span class="px-2.5 py-1.5">${qty}</span>
            <button type="button" data-idx="${idx}" data-delta="1" class="bag-qty-btn px-2.5 py-1.5 cursor-pointer">+</button>
          </div>
        </div>

        <div class="flex flex-col items-end justify-between self-stretch">
          <div class="font-mono text-sm purple-text whitespace-nowrap">
            ${money(itemTotal)}
          </div>
          <button type="button" data-idx="${idx}" aria-label="Remove item" class="bag-del-btn font-mono text-xs muted-text hover:text-[#332A4A] cursor-pointer leading-none">
            ✕
          </button>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.bag-qty-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      const delta = parseInt(btn.dataset.delta, 10);
      if (!store.bag[idx]) return;
      store.bag[idx].qty += delta;
      if (store.bag[idx].qty <= 0) store.bag.splice(idx, 1);
      persistBag();
      renderBagDrawer();
    });
  });

  container.querySelectorAll('.bag-del-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      if (idx < 0 || idx >= store.bag.length) return;
      store.bag.splice(idx, 1);
      persistBag();
      renderBagDrawer();
    });
  });
}