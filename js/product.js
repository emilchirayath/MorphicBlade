const currentProduct = document.body.dataset.product;
byId('detail-add-bag-btn').addEventListener('click', () => {
  addToBag(currentProduct, store.selectedTints[currentProduct]);
});
