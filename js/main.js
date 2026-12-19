// Shared behaviour across home, collection, catalogue and product documents.
const byId = id => document.getElementById(id);
const shopData = JSON.parse(byId('store-data').textContent);
const EYEWEAR_COLLECTION = shopData.products;
const LENS_TINTS = shopData.tints || {};
const money = value => '₹' + value.toLocaleString('en-IN');
const page = document.body.dataset.page;
const pathForProduct = id => '/products/' + encodeURIComponent(id) + '.html';
const escapeText = value => String(value).replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[c]);

function productImageList(product) {
  if (Array.isArray(product?.images) && product.images.length) return product.images;
  return product?.image ? [product.image] : [];
}

// Only line items are needed to restore the bag. Prices always come from the catalogue.
function readBag() {
  try {
    const rows = JSON.parse(sessionStorage.getItem('mb:bag') || '[]');
    if (!Array.isArray(rows)) return [];
    const seen = new Set();
    return rows.filter(item => {
      const p = EYEWEAR_COLLECTION.find(product => product.id === item?.productId);
      const tints = Array.isArray(p?.tints) ? p.tints : [];
      const tintOk = !tints.length || tints.includes(item.tintKey);
      if (!p || !tintOk || !Number.isSafeInteger(item.qty) || item.qty < 1) return false;
      const key = p.id + ':' + (item.tintKey || 'default');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(({ productId, tintKey, qty }) => ({ productId, tintKey: tintKey || 'default', qty }));
  } catch { return []; }
}

const store = window.MORPHIC_STATE = {
  selectedTints: Object.fromEntries(EYEWEAR_COLLECTION.map(p => [p.id, p.tints?.[0] || 'default'])),
  bag: readBag()
};

function persistBag() {
  try { sessionStorage.setItem('mb:bag', JSON.stringify(store.bag)); } catch {}
}

window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  store.bag = readBag();
  if (byId('bag-backdrop')?.classList.contains('open')) renderBagDrawer();
});

function anySecondaryModalOpen() {
  return ['filter-sort-backdrop','account-backdrop','bag-backdrop'].some(id => byId(id)?.classList.contains('open'));
}

window.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || (typeof submittingOrder !== 'undefined' && submittingOrder)) return;
  if (byId('filter-sort-backdrop')?.classList.contains('open')) closeFilterSortDrawer();
  else if (byId('account-backdrop')?.classList.contains('open')) closeAccountDrawer();
  else if (byId('bag-backdrop')?.classList.contains('open')) closeBagDrawer();
  else if (page === 'product') location.assign('/products.html');
  else if (page !== 'home') location.assign('/index.html');
});

function runPreloader() {
  const preloader = document.getElementById('preloader');
  const bar = document.getElementById('preloader-bar');
  const counter = document.getElementById('preloader-counter');
  if (!preloader) return;

  let alreadySeen = false;
  try {
    alreadySeen = sessionStorage.getItem('mb_preloader_seen') === '1';
  } catch {}

  if (alreadySeen) {
    preloader.classList.add('loaded');
    if (bar) bar.style.width = '100%';
    if (counter) counter.textContent = '100';
    return;
  }

  const duration = 900;
  const startTime = performance.now();

  function tick(now) {
    const elapsed = now - startTime;
    const t = Math.min(1, elapsed / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const pct = Math.round(eased * 100);

    if (bar) bar.style.width = `${pct}%`;
    if (counter) counter.textContent = String(pct).padStart(3, '0');

    if (t < 1) {
      requestAnimationFrame(tick);
    } else {
      setTimeout(() => {
        preloader.classList.add('loaded');
        try { sessionStorage.setItem('mb_preloader_seen', '1'); } catch {}
      }, 100);
    }
  }

  requestAnimationFrame(tick);
}

function showToast(text) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  document.getElementById('toast-msg').textContent = text;
  toast.classList.remove('opacity-0', 'translate-y-2');
  toast.classList.add('opacity-100', 'translate-y-0');
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => {
    toast.classList.remove('opacity-100', 'translate-y-0');
    toast.classList.add('opacity-0', 'translate-y-2');
  }, 2000);
}

function renderEyewearArtwork(product, activeTint, sizeClass = 'w-52 sm:w-64 h-24') {
  const cover = productImageList(product)[0];
  if (cover) {
    const src = cover.startsWith('/') ? cover : '/' + cover;
    return `<img class="product-photo ${sizeClass}" src="${escapeText(src)}" alt="${escapeText(product.name)}">`;
  }
  const isShield = product.shape === 'shield' || product.shape === 'wrap';
  const lensFill = activeTint?.fill || '#6E7378';

  if (isShield) {
    return `
      <svg class="${sizeClass} text-iron-gray" viewBox="0 0 220 76" fill="none">
        <path d="M24 24C58 13 162 13 196 24L188 54C158 58 126 56 110 47C94 56 62 58 32 54L24 24Z" fill="${lensFill}" fill-opacity="0.58" stroke="#332A4A" stroke-width="2"/>
        <path d="M24 24C58 13 162 13 196 24" stroke="#332A4A" stroke-width="3.2" stroke-linecap="round"/>
        <circle cx="33" cy="25" r="2.6" fill="#332A4A"/>
        <circle cx="72" cy="20" r="2.6" fill="#332A4A"/>
        <circle cx="110" cy="19" r="2.6" fill="#332A4A"/>
        <circle cx="148" cy="20" r="2.6" fill="#332A4A"/>
        <circle cx="187" cy="25" r="2.6" fill="#332A4A"/>
        <circle cx="37" cy="51" r="2.4" fill="#332A4A"/>
        <circle cx="101" cy="46" r="2.4" fill="#332A4A"/>
        <circle cx="119" cy="46" r="2.4" fill="#332A4A"/>
        <circle cx="183" cy="51" r="2.4" fill="#332A4A"/>
        <path d="M24 27L6 34L2 46M196 27L214 34L218 46" stroke="#332A4A" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `;
  }

  return `
    <svg class="${sizeClass} text-iron-gray" viewBox="0 0 220 76" fill="none">
      <rect x="20" y="20" width="76" height="36" rx="${product.shape === 'oval' ? '18' : '7'}" stroke="#332A4A" stroke-width="2.6" fill="${lensFill}" fill-opacity="0.52"/>
      <rect x="124" y="20" width="76" height="36" rx="${product.shape === 'oval' ? '18' : '7'}" stroke="#332A4A" stroke-width="2.6" fill="${lensFill}" fill-opacity="0.52"/>
      <path d="M96 29H124" stroke="#332A4A" stroke-width="3"/>
      <path d="M20 27L5 33L2 45M200 27L215 33L218 45" stroke="#332A4A" stroke-width="2.2" stroke-linecap="round"/>
    </svg>
  `;
}

document.querySelectorAll('[data-art]').forEach(target => {
  const product = EYEWEAR_COLLECTION.find(p => p.id === target.dataset.art);
  if (!product) return;
  const size = target.dataset.size === 'detail' ? 'w-64 sm:w-80 h-28 sm:h-36' : undefined;
  const tintKey = Array.isArray(product.tints) ? product.tints[0] : undefined;
  target.innerHTML = renderEyewearArtwork(product, tintKey ? LENS_TINTS[tintKey] : undefined, size);
});

if (page === 'home') {
  // The portrait is supplied separately by the store owner.
  const portrait = byId('hero-bust-img');
  if (portrait) {
    const hideMissingImage = () => { portrait.style.visibility = 'hidden'; };
    portrait.addEventListener('error', hideMissingImage);
    if (portrait.complete && !portrait.naturalWidth) hideMissingImage();
  }
  runPreloader();
}