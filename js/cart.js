function addToBag(productId, tintKey) {
  const existing = store.bag.find(item => item.productId === productId && item.tintKey === tintKey);
  if (existing) existing.qty += 1;
  else store.bag.push({ productId, tintKey, qty: 1 });
  persistBag();
  const prod = EYEWEAR_COLLECTION.find(p => p.id === productId);
  showToast(`${prod.name} Added`);
}

const bagBackdrop = document.getElementById('bag-backdrop');
const bagDrawer = document.getElementById('bag-drawer');

function openBagDrawer() {
  renderBagDrawer();
  bagBackdrop.classList.add('open');
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      bagDrawer.classList.add('open');
    });
  });
}

function closeBagDrawer() {
  bagDrawer.classList.remove('open');
  bagBackdrop.classList.remove('open');
}

document.querySelectorAll('.shared-bag-btn').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    openBagDrawer();
  });
});

document.getElementById('bag-close-btn').addEventListener('click', closeBagDrawer);
bagBackdrop.addEventListener('click', (e) => {
  if (e.target === bagBackdrop) closeBagDrawer();
});

function renderBagDrawer() {
  if (!submittingOrder) paymentNotice('');
  const container = document.getElementById('bag-items');
  const checkoutTotalEl = document.getElementById('checkout-btn-total');
  const checkoutBtn = document.getElementById('checkout-btn');

  const subtotal = store.bag.reduce((sum, item) => {
    const prod = EYEWEAR_COLLECTION.find(p => p.id === item.productId);
    return sum + (prod ? prod.price * item.qty : 0);
  }, 0);

  if (checkoutTotalEl) checkoutTotalEl.textContent = `${money(subtotal)}`;

  if (store.bag.length === 0) {
    checkoutBtn.disabled = true;
    container.innerHTML = `
      <div class="h-full flex items-center justify-center py-16">
        <p class="font-mono text-xs uppercase tracking-[0.2em] drawer-muted-text">BAG EMPTY</p>
      </div>
    `;
    return;
  }

  checkoutBtn.disabled = submittingOrder;
  container.innerHTML = store.bag.map((item, idx) => {
    const prod = EYEWEAR_COLLECTION.find(p => p.id === item.productId);
    const tintObj = LENS_TINTS[item.tintKey] || LENS_TINTS[prod.tints[0]];
    const itemTotal = prod.price * item.qty;

    return `
      <div class="grid grid-cols-[64px_1fr_auto] gap-3 items-start py-2">
        <div class="w-16 h-14 bg-steel-gray/25 rounded-[4px] flex items-center justify-center px-1">
          ${renderEyewearArtwork(prod, tintObj, 'w-14 h-9')}
        </div>

        <div class="space-y-2 min-w-0">
          <div class="font-mono text-xs leading-snug purple-text break-words">
            ${escapeText(prod.name)}
          </div>

          <div class="font-mono text-xs">
            <span class="text-[#332A4A]">${money(prod.price)}</span>
          </div>

          <div class="inline-flex items-center bg-steel-gray/25 rounded-[4px] font-mono text-xs purple-text">
            <button type="button" data-idx="${idx}" data-delta="-1" class="bag-qty-btn px-2.5 py-1.5 cursor-pointer">−</button>
            <span class="px-2.5 py-1.5">${item.qty}</span>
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
      store.bag[idx].qty += delta;
      if (store.bag[idx].qty <= 0) store.bag.splice(idx, 1);
      persistBag();
      renderBagDrawer();
    });
  });

  container.querySelectorAll('.bag-del-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const idx = parseInt(btn.dataset.idx, 10);
      store.bag.splice(idx, 1);
      persistBag();
      renderBagDrawer();
    });
  });
}
