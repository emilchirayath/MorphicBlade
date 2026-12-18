// The catalogue is independent of the featured collection.
const filterSortBackdrop = byId('filter-sort-backdrop');
const filterSortDrawer = byId('filter-sort-drawer');
const bannerFilterBtn = byId('banner-filter-btn');
const grid = byId('products-three-cards');
const cards = [...grid.querySelectorAll('[data-frame]')];
const shapes = { shield: ['shield','rimless'], wrap: ['wrap','angular'], oval: ['oval','slim'] };
const params = new URLSearchParams(location.search);
let catalogueShapeFilter = Object.hasOwn(shapes,params.get('shape')) ? params.get('shape') : 'all';
let catalogueSortAsc = params.get('sort') !== 'desc';

function getFilteredProducts(shape = catalogueShapeFilter) {
  return cards.filter(card => shape === 'all' || shapes[shape]?.includes(card.dataset.shape))
    .sort((a,b) => (a.dataset.price-b.dataset.price) * (catalogueSortAsc ? 1 : -1));
}
function renderFullCatalogueCards() {
  grid.replaceChildren(...getFilteredProducts());
  const url = new URL(location.href);
  if (catalogueShapeFilter === 'all') url.searchParams.delete('shape');
  else url.searchParams.set('shape',catalogueShapeFilter);
  if (catalogueSortAsc) url.searchParams.delete('sort');
  else url.searchParams.set('sort','desc');
  history.replaceState(history.state,'',url);
}
grid.addEventListener('click', event => {
  const button = event.target.closest('.card-add-btn');
  if (button) addToBag(button.dataset.id,store.selectedTints[button.dataset.id]);
});
for (const button of filterSortDrawer.querySelectorAll('.cat-filter-btn')) {
  const count = getFilteredProducts(button.dataset.shape).length;
  button.lastElementChild.textContent = String(count).padStart(2,'0');
  button.disabled = count === 0;
}
window.addEventListener('pagehide', () => {
  history.replaceState({ ...history.state, scroll: byId('products-backdrop').scrollTop },'');
});

function syncFilterSortDrawerButtons() {
  document.querySelectorAll('.cat-filter-btn').forEach(b => {
    const active = b.dataset.shape === catalogueShapeFilter;
    b.classList.toggle('is-active', active);
  });

  const ascBtn = document.getElementById('popup-sort-asc-btn');
  const descBtn = document.getElementById('popup-sort-desc-btn');
  if (ascBtn && descBtn) {
    ascBtn.classList.toggle('is-active', catalogueSortAsc);
    descBtn.classList.toggle('is-active', !catalogueSortAsc);
  }

  const countEl = document.getElementById('filter-active-count');
  if (countEl) {
    const count = getFilteredProducts().length;
    countEl.textContent = `${String(count).padStart(2, '0')} ${count === 1 ? 'Frame' : 'Frames'}`;
  }
}

function openFilterSortDrawer() {
  syncFilterSortDrawerButtons();
  filterSortBackdrop.classList.add('open');
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      filterSortDrawer.classList.add('open');
    });
  });
}

function closeFilterSortDrawer() {
  filterSortDrawer.classList.remove('open');
  filterSortBackdrop.classList.remove('open');
}

bannerFilterBtn.addEventListener('click', openFilterSortDrawer);
document.getElementById('filter-sort-close-btn').addEventListener('click', closeFilterSortDrawer);
document.getElementById('filter-sort-apply-btn').addEventListener('click', closeFilterSortDrawer);
document.getElementById('filter-sort-reset-btn').addEventListener('click', () => {
  catalogueShapeFilter = 'all';
  catalogueSortAsc = true;
  syncFilterSortDrawerButtons();
  renderFullCatalogueCards();
  showToast('Filters Cleared');
});
filterSortBackdrop.addEventListener('click', (e) => {
  if (e.target === filterSortBackdrop) closeFilterSortDrawer();
});

document.getElementById('popup-sort-asc-btn').addEventListener('click', () => {
  catalogueSortAsc = true;
  syncFilterSortDrawerButtons();
  renderFullCatalogueCards();
  showToast('Sorted Low to High');
});

document.getElementById('popup-sort-desc-btn').addEventListener('click', () => {
  catalogueSortAsc = false;
  syncFilterSortDrawerButtons();
  renderFullCatalogueCards();
  showToast('Sorted High to Low');
});

document.querySelectorAll('.cat-filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    catalogueShapeFilter = btn.dataset.shape;
    syncFilterSortDrawerButtons();
    renderFullCatalogueCards();
  });
});

renderFullCatalogueCards();
syncFilterSortDrawerButtons();
if (history.state?.scroll) byId('products-backdrop').scrollTop = history.state.scroll;
