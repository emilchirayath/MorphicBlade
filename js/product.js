const productId = document.body.dataset.product;
const addBtn = document.getElementById('detail-add-bag-btn');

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
