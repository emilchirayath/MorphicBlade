// The catalogue is independent of the featured collection.
const filterSortBackdrop = byId('filter-sort-backdrop');
const filterSortDrawer = byId('filter-sort-drawer');
const bannerFilterBtn = byId('banner-filter-btn');
const grid = byId('products-three-cards');
const cards = grid ? [...grid.querySelectorAll('[data-frame]')] : [];
cards.forEach((card, idx) => { card.dataset.slotIndex = String(idx); });

const shapes = {
  shield: ['shield', 'rimless'],
  wrap: ['wrap', 'angular'],
  oval: ['oval', 'slim']
};
const validShapeKeys = Object.keys(shapes);

const params = new URLSearchParams(location.search);
const initialShapeParam = params.get('shape') || '';
const parsedShapes = initialShapeParam
  .split(',')
  .map(s => s.trim().toLowerCase())
  .filter(s => Object.hasOwn(shapes, s));

// Committed state (currently displayed on the catalogue)
let catalogueSelectedShapes = new Set(parsedShapes); // empty Set means 'all'
let catalogueSortAsc = params.get('sort') !== 'desc';

// Pending draft state (only applied when Apply is clicked)
let pendingSelectedShapes = new Set(catalogueSelectedShapes);
let pendingSortAsc = catalogueSortAsc;

function getFilteredProducts(selectedSet = catalogueSelectedShapes, sortAsc = catalogueSortAsc) {
  let allowed = null;
  if (selectedSet && selectedSet.size > 0 && selectedSet.size < validShapeKeys.length) {
    allowed = new Set();
    selectedSet.forEach(key => {
      (shapes[key] || [key]).forEach(s => allowed.add(s));
    });
  }
  return cards
    .filter(card => {
      if (!allowed) return true;
      const cardShape = (card.dataset.shape || '').toLowerCase();
      return allowed.has(cardShape);
    })
    .sort((a, b) => {
      const priceA = Number(a.dataset.price) || 0;
      const priceB = Number(b.dataset.price) || 0;
      const priceDiff = (priceA - priceB) * (sortAsc ? 1 : -1);
      return priceDiff !== 0 ? priceDiff : Number(a.dataset.slotIndex) - Number(b.dataset.slotIndex);
    });
}

function renderFullCatalogueCards() {
  if (!grid) return;
  grid.replaceChildren(...getFilteredProducts(catalogueSelectedShapes, catalogueSortAsc));
  const url = new URL(location.href);
  if (catalogueSelectedShapes.size === 0 || catalogueSelectedShapes.size === validShapeKeys.length) {
    url.searchParams.delete('shape');
  } else {
    url.searchParams.set('shape', [...catalogueSelectedShapes].join(','));
  }
  if (catalogueSortAsc) url.searchParams.delete('sort');
  else url.searchParams.set('sort', 'desc');
  history.replaceState(history.state, '', url);
}

// Same-page seamless expand transition state
let activeProductOverlay = null;
let isProductTransitioning = false;

function closeProductOverlay(updateHistory = true) {
  if (!activeProductOverlay) return;
  const overlay = activeProductOverlay;
  activeProductOverlay = null;

  overlay.style.opacity = '0';
  document.body.style.overflow = '';

  setTimeout(() => {
    overlay.remove();
  }, 220);

  if (updateHistory && location.pathname !== '/products.html') {
    history.pushState({ view: 'products' }, '', '/products.html');
  }
}

window.addEventListener('popstate', () => {
  if (activeProductOverlay && location.pathname === '/products.html') {
    closeProductOverlay(false);
  }
});

async function openProductOverlay(link, card, sourceImg) {
  const href = link.getAttribute('href');
  if (!href || isProductTransitioning) return;

  isProductTransitioning = true;
  const productId = card.dataset.frame;
  const startRect = sourceImg.getBoundingClientRect();
  const imgSrc = sourceImg.currentSrc || sourceImg.src;

  // 1. Fetch the real single-product HTML in the background
  let doc;
  try {
    const res = await fetch(href, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('Failed to load product');
    const html = await res.text();
    doc = new DOMParser().parseFromString(html, 'text/html');
  } catch (_) {
    isProductTransitioning = false;
    window.location.href = href;
    return;
  }

  const fetchedBackdrop = doc.getElementById('product-detail-backdrop');
  if (!fetchedBackdrop) {
    isProductTransitioning = false;
    window.location.href = href;
    return;
  }

  // 2. Mount the single-product view invisibly to measure the exact destination image slot
  const overlay = fetchedBackdrop.cloneNode(true);
  overlay.id = 'product-detail-backdrop';
  overlay.style.opacity = '0';
  overlay.style.transition = 'opacity 220ms ease';
  overlay.style.pointerEvents = 'auto';

  const panel = overlay.querySelector('.product-detail-panel');
  if (panel) {
    panel.style.opacity = '0';
    panel.style.transition = 'opacity 280ms ease';
  }

  document.body.appendChild(overlay);
  activeProductOverlay = overlay;
  document.body.style.overflow = 'hidden';

  const targetImg = overlay.querySelector('#product-gallery img');
  if (!targetImg) {
    overlay.style.opacity = '1';
    if (panel) panel.style.opacity = '1';
    isProductTransitioning = false;
    history.pushState({ view: 'product', id: productId }, '', href);
    return;
  }

  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const endRect = targetImg.getBoundingClientRect();
  targetImg.style.visibility = 'hidden';

  // 3. Create the flying clone at the exact grid position
  const clone = document.createElement('img');
  clone.src = imgSrc;
  clone.alt = '';
  clone.className = 'product-flip-clone';
  clone.style.left = `${startRect.left}px`;
  clone.style.top = `${startRect.top}px`;
  clone.style.width = `${startRect.width}px`;
  clone.style.height = `${startRect.height}px`;
  clone.style.objectFit = 'contain';
  document.body.appendChild(clone);

  // 4. Fade in the backdrop and glide the image into the left hero slot
  requestAnimationFrame(() => {
    overlay.style.opacity = '1';
    clone.style.left = `${endRect.left}px`;
    clone.style.top = `${endRect.top}px`;
    clone.style.width = `${endRect.width}px`;
    clone.style.height = `${endRect.height}px`;
  });

  // 5. Land the image and fade in the details on the right
  const finish = () => {
    targetImg.style.visibility = '';
    if (panel) panel.style.opacity = '1';
    clone.remove();
    isProductTransitioning = false;
  };

  clone.addEventListener('transitionend', finish, { once: true });
  setTimeout(finish, 520);

  history.pushState({ view: 'product', id: productId }, '', href);

  // Wire up BAG + button inside the overlay
  const addBtn = overlay.querySelector('#detail-add-bag-btn');
  addBtn?.addEventListener('click', () => {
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

  // Wire up desktop vertical mouse-wheel -> horizontal gallery slide
  const gallery = overlay.querySelector('#product-gallery');
  let wheelLock = false;
  overlay.addEventListener('wheel', we => {
    if (!gallery || window.innerWidth < 768) return;
    if (Math.abs(we.deltaY) <= Math.abs(we.deltaX)) return;

    const slideWidth = gallery.clientWidth;
    if (!slideWidth || gallery.scrollWidth <= slideWidth) return;

    we.preventDefault();
    if (wheelLock) return;

    const direction = we.deltaY > 0 ? 1 : -1;
    const currentIndex = Math.round(gallery.scrollLeft / slideWidth);
    const maxIndex = Math.max(0, Math.round(gallery.scrollWidth / slideWidth) - 1);
    const nextIndex = Math.min(maxIndex, Math.max(0, currentIndex + direction));

    if (nextIndex === currentIndex) return;

    wheelLock = true;
    gallery.scrollTo({
      left: nextIndex * slideWidth,
      behavior: 'smooth'
    });

    setTimeout(() => {
      wheelLock = false;
    }, 380);
  }, { passive: false });
}

// Quick Buy click (isolated from navigation)
grid?.addEventListener('click', event => {
  const button = event.target.closest('.card-add-btn');
  if (button) {
    event.stopPropagation();
    if (typeof addToBag === 'function') addToBag(button.dataset.id);
    return;
  }

  // Product card click -> seamless same-page expand transition on desktop
  const link = event.target.closest('a.card-open-product-btn');
  if (!link) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;

  const card = link.closest('[data-frame]');
  const sourceImg = card?.querySelector('.card-art img');
  if (!card || !sourceImg) return;

  if (window.innerWidth >= 768) {
    event.preventDefault();
    openProductOverlay(link, card, sourceImg);
    return;
  }

  // Mobile fallback: native navigation
  const rect = sourceImg.getBoundingClientRect();
  try {
    sessionStorage.setItem('mb-product-transition', JSON.stringify({
      id: card.dataset.frame,
      src: sourceImg.currentSrc || sourceImg.src,
      rect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      },
      ts: Date.now()
    }));
  } catch (_) {}
  sourceImg.classList.add('is-transitioning-media');
});

if (filterSortDrawer) {
  for (const button of filterSortDrawer.querySelectorAll('.cat-filter-btn')) {
    const key = button.dataset.shape;
    const countSet = key === 'all' ? new Set() : new Set([key]);
    const count = getFilteredProducts(countSet, true).length;
    const countSpan = button.querySelector('.filter-count') || button.lastElementChild;
    if (countSpan) {
      countSpan.textContent = String(count).padStart(2, '0');
    }
    button.disabled = count === 0;
  }
}

window.addEventListener('pagehide', () => {
  const backdrop = byId('products-backdrop');
  if (backdrop) {
    history.replaceState({ ...history.state, scroll: backdrop.scrollTop }, '');
  }
});

function syncFilterSortDrawerButtons() {
  const allSelected = pendingSelectedShapes.size === 0;
  document.querySelectorAll('.cat-filter-btn').forEach(b => {
    const key = b.dataset.shape;
    const active = key === 'all' ? allSelected : pendingSelectedShapes.has(key);
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-checked', String(active));
  });

  const ascBtn = byId('popup-sort-asc-btn');
  const descBtn = byId('popup-sort-desc-btn');
  if (ascBtn && descBtn) {
    ascBtn.classList.toggle('is-active', pendingSortAsc);
    ascBtn.setAttribute('aria-checked', String(pendingSortAsc));
    descBtn.classList.toggle('is-active', !pendingSortAsc);
    descBtn.setAttribute('aria-checked', String(!pendingSortAsc));
  }

  const countEl = byId('filter-active-count');
  if (countEl) {
    const count = getFilteredProducts(pendingSelectedShapes, pendingSortAsc).length;
    countEl.textContent = `${String(count).padStart(2, '0')} ${count === 1 ? 'Frame' : 'Frames'}`;
  }
}

function openFilterSortDrawer() {
  if (!filterSortBackdrop || !filterSortDrawer) return;
  pendingSelectedShapes = new Set(catalogueSelectedShapes);
  pendingSortAsc = catalogueSortAsc;
  syncFilterSortDrawerButtons();
  filterSortBackdrop.classList.add('open');
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      filterSortDrawer.classList.add('open');
    });
  });
}

function closeFilterSortDrawer() {
  filterSortDrawer?.classList.remove('open');
  filterSortBackdrop?.classList.remove('open');
}

bannerFilterBtn?.addEventListener('click', openFilterSortDrawer);
byId('filter-sort-close-btn')?.addEventListener('click', closeFilterSortDrawer);

byId('filter-sort-apply-btn')?.addEventListener('click', () => {
  catalogueSelectedShapes = new Set(pendingSelectedShapes);
  catalogueSortAsc = pendingSortAsc;
  renderFullCatalogueCards();
  closeFilterSortDrawer();
});

byId('filter-sort-reset-btn')?.addEventListener('click', () => {
  pendingSelectedShapes = new Set();
  pendingSortAsc = true;
  syncFilterSortDrawerButtons();
});

filterSortBackdrop?.addEventListener('click', e => {
  if (e.target === filterSortBackdrop) closeFilterSortDrawer();
});

byId('popup-sort-asc-btn')?.addEventListener('click', () => {
  pendingSortAsc = true;
  syncFilterSortDrawerButtons();
});

byId('popup-sort-desc-btn')?.addEventListener('click', () => {
  pendingSortAsc = false;
  syncFilterSortDrawerButtons();
});

document.querySelectorAll('.cat-filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.shape || 'all';
    if (key === 'all') {
      pendingSelectedShapes.clear();
    } else {
      if (pendingSelectedShapes.has(key)) {
        pendingSelectedShapes.delete(key);
      } else {
        pendingSelectedShapes.add(key);
      }
      if (pendingSelectedShapes.size === validShapeKeys.length) {
        pendingSelectedShapes.clear();
      }
    }
    syncFilterSortDrawerButtons();
  });
});

renderFullCatalogueCards();
syncFilterSortDrawerButtons();
const productsBackdrop = byId('products-backdrop');
if (history.state?.scroll && productsBackdrop) {
  productsBackdrop.scrollTop = history.state.scroll;
}
