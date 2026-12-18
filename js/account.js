// Customer identity is always restored from an HttpOnly session cookie.
const accountBackdrop = byId('account-backdrop');
const accountDrawer = byId('account-drawer');
const emailInput = byId('account-email-input');
const passwordInput = byId('account-password-input');
const loginForm = byId('account-login-form');
const accountError = byId('account-error');
const historyList = byId('order-list');
const accountEvents = 'BroadcastChannel' in window ? new BroadcastChannel('mb-account') : null;
let customer = null, authBusy = false, returnToBag = false;
let sessionVersion = 0, historyVersion = 0, nextPage = null;
let accountOpener = null, submittingOrder = false, orderAttempt = null;

async function api(path, data) {
  if (location.protocol === 'file:') throw Error('Open the store with Start-Morphicblade.cmd to use your account.');
  const headers = { Accept: 'application/json' };
  if (customer) headers['X-Session-Key'] = customer.sessionKey;
  if (data) headers['Content-Type'] = 'application/json';
  let response, result;
  try {
    response = await fetch('/api/' + path, {
      method: data ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store',
      headers, body: data ? JSON.stringify(data) : undefined, signal: AbortSignal.timeout(15000)
    });
    result = await response.json();
  } catch {
    throw Error('Could not reach the store. Check your connection and try again.');
  }
  if (!response.ok) throw Object.assign(Error(result.error || 'Please try again.'), { status: response.status });
  return result;
}

function nameFromEmail(email) {
  const local = email.split('@')[0];
  const words = local.split('+')[0].split(/[._-]+/).filter(Boolean);
  return words.map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ') || local;
}

function part(parent, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  parent.append(node);
  return node;
}
const orderDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

function displayOrder(order) {
  const card = part(historyList, 'article', 'receipt');
  const heading = part(card, 'div', 'receipt-heading');
  part(heading, 'h5', '', (order.mode === 'test' ? 'Test · ' : '') + order.ref);
  part(heading, 'time', '', orderDate.format(new Date(order.placed))).dateTime = order.placed;
  for (const item of order.items) {
    const row = part(card, 'div', 'receipt-item');
    const picture = part(row, 'div', 'receipt-image');
    const product = EYEWEAR_COLLECTION.find(p => p.id === item.productId);
    const tint = LENS_TINTS[item.tintKey];
    picture.setAttribute('aria-hidden', 'true');
    if (product && tint) picture.innerHTML = renderEyewearArtwork(product, tint, 'w-full');
    const info = part(row, 'div', 'receipt-info');
    part(info, 'div', '', item.name.replace('[ ELYTRA ]', 'Elytra'));
    part(info, 'div', 'receipt-option', item.tint + ' · Qty ' + item.qty);
    part(row, 'span', '', money(item.price * item.qty));
  }
  const total = part(card, 'div', 'receipt-total');
  part(total, 'span', '', 'Total');
  part(total, 'span', '', money(order.total));
}

async function loadHistory(before = null) {
  const version = ++historyVersion;
  const note = byId('history-note');
  const more = byId('history-more');
  if (!before) historyList.replaceChildren();
  note.textContent = 'Loading orders…';
  more.hidden = byId('history-shop').hidden = true;
  try {
    const result = await api('orders' + (before ? '?before=' + before : ''));
    if (version !== historyVersion) return;
    result.orders.forEach(displayOrder);
    nextPage = result.next;
    more.hidden = !nextPage;
    more.textContent = 'Show earlier orders';
    note.textContent = historyList.childElementCount ? '' : 'No orders yet. Your first order will appear here.';
    byId('history-shop').hidden = !!historyList.childElementCount;
  } catch (error) {
    if (version !== historyVersion) return;
    if (error.status === 401) {
      showAccount(null);
      accountError.textContent = error.message;
      return;
    }
    note.textContent = error.message;
    nextPage = before;
    more.textContent = 'Retry';
    more.hidden = false;
  }
}

function setBusy(busy) {
  authBusy = busy;
  for (const el of [...loginForm.elements, byId('account-sign-out-btn')]) el.disabled = busy;
  byId('auth-submit').textContent = busy ? 'Please wait…' : 'Continue';
}
function showAccount(user) {
  customer = user;
  ++historyVersion;
  byId('account-loading').hidden = byId('account-retry').hidden = true;
  byId('account-signed-out-view').hidden = !!user;
  byId('account-signed-in-view').hidden = byId('account-sign-out-btn').hidden = !user;
  byId('account-active-name').textContent = user ? nameFromEmail(user.email) : '';
  byId('account-active-email').textContent = user?.email || '';
  historyList.replaceChildren();
  byId('history-note').textContent = '';
  accountError.textContent = '';
  accountDrawer.scrollTop = 0;
  passwordInput.value = '';
  if (!accountBackdrop.classList.contains('open')) return;
  if (user) {
    byId('account-active-name').focus({ preventScroll: true });
    loadHistory();
  } else emailInput.focus({ preventScroll: true });
}
async function refreshAccount() {
  if (authBusy) return;
  if (location.protocol === 'file:') return showAccount(null);
  const version = ++sessionVersion;
  byId('account-loading').hidden = false;
  byId('account-signed-out-view').hidden = byId('account-signed-in-view').hidden = true;
  byId('account-sign-out-btn').hidden = byId('account-retry').hidden = true;
  accountError.textContent = '';
  ++historyVersion;
  try {
    const result = await api('session');
    if (version === sessionVersion) showAccount(result.user);
  } catch (error) {
    if (version !== sessionVersion) return;
    showAccount(null);
    accountError.textContent = error.message;
    byId('account-retry').hidden = false;
  }
}
function openAccountDrawer(forCheckout = false) {
  accountOpener = document.activeElement;
  returnToBag = forCheckout;
  accountBackdrop.classList.add('open');
  accountDrawer.classList.add('open');
  byId('account-close-btn').focus({ preventScroll: true });
  refreshAccount();
}
function closeAccountDrawer() {
  returnToBag = false;
  passwordInput.value = '';
  accountDrawer.classList.remove('open');
  accountBackdrop.classList.remove('open');
  accountOpener?.focus({ preventScroll: true });
}
document.querySelectorAll('.shared-account-btn').forEach(btn => {
  btn.addEventListener('click', () => openAccountDrawer());
});
byId('account-close-btn').onclick = closeAccountDrawer;
accountBackdrop.onclick = e => { if (e.target === accountBackdrop) closeAccountDrawer(); };
accountDrawer.addEventListener('keydown', event => {
  if (event.key !== 'Tab') return;
  const controls = [...accountDrawer.querySelectorAll('button:enabled,input:enabled')].filter(el => el.getClientRects().length);
  const first = controls[0], last = controls.at(-1);
  if (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement))) {
    event.preventDefault(); last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault(); first.focus();
  }
});
byId('history-more').onclick = () => loadHistory(nextPage);
byId('history-shop').onclick = () => { closeAccountDrawer(); location.assign('/products.html'); };
byId('account-retry').onclick = refreshAccount;
byId('account-google-btn').onclick = async () => {
  if (authBusy) return;
  accountError.textContent = '';
  setBusy(true);
  try {
    const { url } = await api('google/start', {});
    sessionStorage.setItem('mb-signin-bag', JSON.stringify({ items: store.bag, returnToBag, page: location.pathname + location.search }));
    location.assign(url);
  } catch (error) {
    accountError.textContent = error.message;
    setBusy(false);
  }
};
loginForm.addEventListener('submit', async e => {
  e.preventDefault();
  if (authBusy) return;
  if ([...passwordInput.value].length < 8 || !passwordInput.value.trim()) {
    accountError.textContent = 'Use at least 8 characters for your password.';
    passwordInput.focus();
    return;
  }
  ++sessionVersion;
  accountError.textContent = '';
  setBusy(true);
  try {
    const { user } = await api('continue', {
      email: emailInput.value.trim(), password: passwordInput.value
    });
    loginForm.reset();
    accountEvents?.postMessage('session');
    if (returnToBag && store.bag.length) {
      closeAccountDrawer();
      showAccount(user);
      openBagDrawer();
      byId('checkout-btn').focus();
    } else showAccount(user);
  } catch (error) {
    accountError.textContent = error.message;
    passwordInput.value = '';
  } finally {
    setBusy(false);
    if (accountError.textContent) passwordInput.focus();
  }
});
byId('account-sign-out-btn').onclick = async () => {
  if (authBusy) return;
  ++sessionVersion;
  setBusy(true);
  try {
    await api('logout', {});
    loginForm.reset();
    orderAttempt = null;
    showAccount(null);
    accountEvents?.postMessage('session');
    showToast('Signed out');
  } catch (error) {
    accountError.textContent = 'Sign out failed. ' + error.message;
  } finally {
    setBusy(false);
    if (!customer) emailInput.focus();
  }
};
accountEvents?.addEventListener('message', event => {
  if (event.data === 'session') {
    orderAttempt = null;
    loginForm.reset();
    refreshAccount();
  } else if (event.data === 'orders' && customer && accountBackdrop.classList.contains('open')) {
    loadHistory();
  }
});
window.addEventListener('pageshow', async () => {
  const result = (location.hash || '').match(/^#mb-google-(ok|failed|password)$/)?.[1];
  if (!result) {
    if (authBusy) setBusy(false);
    return refreshAccount();
  }
  // Google returns to the root. Continue on the original store page, including filter choices.
  if (location.pathname === '/') {
    let target;
    try { target = new URL(JSON.parse(sessionStorage.getItem('mb-signin-bag'))?.page || '/', location.origin); } catch {}
    if (target && target.origin === location.origin && target.pathname !== '/' && target.pathname.endsWith('.html')) {
      location.replace(target.href.split('#')[0] + location.hash);
      return;
    }
  }
  history.replaceState(null, '', location.pathname + location.search);
  let review = false;
  try {
    const saved = JSON.parse(sessionStorage.getItem('mb-signin-bag'));
    sessionStorage.removeItem('mb-signin-bag');
    if (Array.isArray(saved?.items)) {
      store.bag = saved.items.filter(item => Number.isSafeInteger(item?.qty) && item.qty > 0 &&
        EYEWEAR_COLLECTION.some(p => p.id === item.productId && p.tints.includes(item.tintKey)));
      persistBag();
      review = !!saved.returnToBag && store.bag.length > 0;
    }
  } catch {}
  await refreshAccount();
  if (result === 'ok' && customer) {
    accountEvents?.postMessage('session');
    if (review) openBagDrawer();
    else openAccountDrawer();
  } else {
    returnToBag = review;
    accountBackdrop.classList.add('open');
    accountDrawer.classList.add('open');
    showAccount(null);
    accountError.textContent = result === 'password'
      ? 'This email already has a password. Use it to sign in.'
      : 'Google sign-in was not completed. Please try again.';
  }
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && customer && accountBackdrop.classList.contains('open')) refreshAccount();
});
