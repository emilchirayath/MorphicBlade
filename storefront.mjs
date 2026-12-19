// Public routes and shared HTML fragments for the store. No build step required.
import { readFileSync, existsSync, realpathSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const read = name => readFileSync(join(root, name), 'utf8').replace(/^\uFEFF/, '');
const markup = (name, fields) => read(name).replace(/\{\{(\w+)\}\}/g, (_, key) => {
  if (!Object.hasOwn(fields, key)) throw Error('Unknown field in ' + name + ' — ' + key);
  return fields[key];
});
const partial = (name, fields = {}) => markup('partials/' + name + '.html', fields).trim();
const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = text => String(text ?? '').replace(/[&<>"']/g, c => htmlEntities[c]);
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const imageFile = /^images\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:webp|png|jpg|jpeg|avif|svg)$/i;
const mediaFile = /^images\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:mp4|webm)$/i;
const webAssetPath = src => src.startsWith('/') ? src : `/${src}`;

const productImages = p => {
  if (Array.isArray(p.images) && p.images.length) return p.images;
  return p.image ? [p.image] : [];
};

export function checkShopData(catalogue, collection) {
  const ids = new Set();
  for (const p of catalogue.products) {
    if (typeof p.id !== 'string' || !slug.test(p.id) || ids.has(p.id)) throw Error('Use a unique product id in products.json — ' + p.id);
    ids.add(p.id);
    if (!Number.isSafeInteger(p.price) || p.price < 1) throw Error('Invalid whole-rupee price for ' + p.id);
    if (!p.name?.trim() || !p.shape?.trim()) throw Error('Missing name or shape for ' + p.id);
    const gallery = productImages(p);
    if (!gallery.length) throw Error('Add at least one image for ' + p.id);
    if (p.image && !imageFile.test(p.image)) throw Error('Use an image path such as images/frame-01.webp for ' + p.id);
    if (Array.isArray(p.images) && (p.images.length > 5 || p.images.some(src => !imageFile.test(src)))) {
      throw Error('Provide up to 5 valid images/* paths in images for ' + p.id);
    }
  }
  if (!collection.name?.trim() || !Array.isArray(collection.productIds) || !collection.productIds.length ||
      new Set(collection.productIds).size !== collection.productIds.length || collection.productIds.some(id => !ids.has(id))) {
    throw Error('Provide a name and a non-empty list of unique product IDs from products.json in collection.json.');
  }
}

// Product prices and checkout share one catalogue for the lifetime of the server.
export const catalogue = JSON.parse(read('products.json'));
export const products = new Map(catalogue.products.map(p => [p.id, p]));
let previousSource, featured;

function currentCollection() {
  try {
    const source = read('collection.json');
    if (source !== previousSource) {
      const collection = JSON.parse(source);
      checkShopData(catalogue, collection);
      featured = { collection, metadata: JSON.stringify({ ...catalogue, collection }).replaceAll('<', '\\u003c') };
      previousSource = source;
    }
  } catch (error) {
    if (!featured) throw error;
    console.warn('Check collection.json. Keeping the last valid collection.', error.message);
  }
  return featured;
}
currentCollection();

function productFields(p) {
  const gallery = productImages(p).map(webAssetPath);
  const cover = gallery[0] ?? '';
  const galleryMarkup = gallery.map((src, i) =>
    `<img src="${escape(src)}" alt="${escape(p.name)} angle ${i + 1}" loading="${i === 0 ? 'eager' : 'lazy'}" decoding="async">`
  ).join('\n');
  const shortMatch = String(p.name ?? '').match(/^\s*(\[\s*[^\]]+\s*\]\s*\d+)\b/);
  const shortName = shortMatch ? shortMatch[1].replace(/\s+/g, ' ').trim() : String(p.name ?? '').split(':')[0].trim();
  return {
    id: p.id,
    name: escape(p.name),
    shortName: escape(shortName),
    price: p.price,
    formattedPrice: '₹' + p.price.toLocaleString('en-IN'),
    compactPrice: '₹' + p.price,
    description: escape(p.description),
    materials: escape(p.materials),
    uv: escape(p.uv),
    shape: escape(p.shape),
    image: escape(cover),
    gallery: galleryMarkup,
    collection: escape(p.collection)
  };
}

export function renderPage(path) {
  let file, title, values = {};
  const detail = path.match(/^\/products\/([a-z0-9-]+)\.html$/);
  if (!detail && !['/', '/index.html', '/morphicblade-v2.html', '/spiral.html', '/products.html'].includes(path)) return null;
  const { collection, metadata } = currentCollection();
  if (path === '/' || path === '/index.html' || path === '/morphicblade-v2.html') {
    file = 'index.html';
    title = 'MORPHICBLADE — Sculptural Eyewear';
  } else if (path === '/spiral.html') {
    file = 'spiral.html';
    title = collection.name + ' — MORPHICBLADE';
  } else if (path === '/products.html') {
    file = 'products.html';
    title = 'Products — MORPHICBLADE';
    values.filter = partial('filter');
    values.cards = [...products.values()].sort((a, b) => a.price - b.price)
      .map(product => partial('card', productFields(product))).join('\n');
  } else if (detail && products.has(detail[1])) {
    const product = products.get(detail[1]);
    values = productFields(product);
    title = product.name + ' — MORPHICBLADE';
    // New IDs receive the default page. A matching HTML file overrides it.
    const custom = 'products/' + product.id + '.html';
    file = existsSync(join(root, custom)) ? custom : 'partials/product.html';
  } else return null;
  const nav = partial(file === 'products.html' ? 'filter-button' : 'products-link');
  return markup(file, {
    ...values,
    head: partial('head', { title: escape(title) }),
    header: partial('header', { nav }),
    collectionName: escape(collection.name),
    firstId: collection.productIds[0],
    drawers: partial('account') + '\n' + partial('bag'),
    scripts: partial('scripts', { shopData: metadata })
  });
}

// Only serve explicitly public files. Configuration, templates and the data folder are private.
const assets = new Set([
  'css/style.css', 'css/account.css', 'fonts/Agnes.otf', 'f1.png',
  'js/main.js', 'js/account.js', 'js/cart.js', 'js/checkout.js', 'js/spiral.js', 'js/products.js', 'js/product.js'
]);
const types = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  otf: 'font/otf',
  svg: 'image/svg+xml',
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm'
};

export function publicAsset(path) {
  const file = path.slice(1);
  if (!assets.has(file) && !imageFile.test(file) && !mediaFile.test(file)) return null;
  let name = join(root, file);
  if (file === 'f1.png' && !existsSync(name)) name = join(root, 'images', 'f1.png');
  if (!existsSync(name)) return null;
  const checked = relative(realpathSync(root), realpathSync(name));
  if (isAbsolute(checked) || checked.startsWith('..')) return null;
  return { type: types[file.split('.').pop().toLowerCase()], body: readFileSync(name) };
}
