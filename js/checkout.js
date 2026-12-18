// Load Razorpay only when a signed-in customer starts payment.
function loadCheckout() {
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => window.Razorpay ? resolve() : script.onerror();
    script.onerror = () => {
      script.remove();
      reject(Error('Could not load Razorpay. Check your connection and try again.'));
    };
    document.head.append(script);
  });
}

function paymentNotice(message) {
  const note = byId('checkout-note');
  note.hidden = !message;
  note.textContent = message || '';
}

async function collectPayment(items) {
  const signature = JSON.stringify([customer.email, items]);
  if (orderAttempt?.signature !== signature) orderAttempt = { signature, requestId: crypto.randomUUID() };
  const attempt = orderAttempt;
  const requestId = attempt.requestId;
  const email = customer.email;
  const expectedPaise = items.reduce((value, item) =>
    value + EYEWEAR_COLLECTION.find(p => p.id === item.productId).price * item.qty, 0) * 100;
  const pendingNotice = 'Payment confirmation is pending. Check Order History before paying again.';
  let result = await api('checkout', { requestId, items, expectedPaise });
  if (result.paid) return result;
  if (!result.pending && !attempt.verifying) {
    if (result.currency !== 'INR' || result.amount !== expectedPaise) throw Error('Refresh and check your bag total.');
    await loadCheckout();
    if (customer?.email !== email) throw Error('Your account changed. Review the bag and try again.');
    const response = await new Promise((resolve, reject) => {
      const popup = new window.Razorpay({
        key: result.keyId,
        order_id: result.orderId,
        amount: result.amount,
        currency: result.currency,
        name: 'MORPHICBLADE',
        description: result.mode === 'test' ? 'Test payment · No money charged' : 'MORPHICBLADE eyewear',
        prefill: { email },
        theme: { color: '#332A4A' },
        handler: resolve,
        modal: { ondismiss: () => resolve(null) }
      });
      try { popup.open(); } catch { reject(Error('Unable to open Razorpay. Please try again.')); }
    });
    if (!response) {
      paymentNotice('Checkout closed. Your bag is unchanged.');
      return null;
    }
    attempt.verifying = true;
    paymentNotice('Verifying payment…');
    try {
      result = await api('checkout/verify', {
        requestId, razorpay_payment_id: response.razorpay_payment_id,
        razorpay_order_id: response.razorpay_order_id, razorpay_signature: response.razorpay_signature
      });
    } catch (error) {
      if (error.status === 401) throw error;
      throw Error(pendingNotice);
    }
  }
  // The bank may confirm after the modal closes. Never open a second charge while waiting.
  for (let attemptNo = 0; !result.paid && attemptNo < 3; attemptNo++) {
    await new Promise(resolve => setTimeout(resolve, 1600));
    result = await api('checkout/status', { requestId });
  }
  if (!result.paid) throw Error(pendingNotice);
  return result;
}
document.getElementById('checkout-btn').addEventListener('click', async () => {
  if (store.bag.length === 0 || submittingOrder) return;
  const checkoutBtn = byId('checkout-btn');
  const bagItems = byId('bag-items');
  paymentNotice('');
  checkoutBtn.disabled = true;
  bagItems.inert = submittingOrder = true;
  let orderRef, testPayment;
  try {
    if (!customer) {
      const result = await api('session');
      if (!result.user) {
        closeBagDrawer();
        openAccountDrawer(true);
        return;
      }
      customer = result.user;
    }
    const items = store.bag.map(({ productId, tintKey, qty }) => ({ productId, tintKey, qty }));
    const receipt = await collectPayment(items);
    if (!receipt?.paid) return;
    paymentNotice('');
    testPayment = receipt.mode === 'test';
    orderRef = receipt.ref;
    orderAttempt = null;
    accountEvents?.postMessage('orders');
    if (accountBackdrop.classList.contains('open') && customer) loadHistory();
    // Keep items added after the checkout request began.
    if (items.length !== store.bag.length || items.some((line, i) =>
      line.productId !== store.bag[i].productId || line.tintKey !== store.bag[i].tintKey || line.qty !== store.bag[i].qty)) {
      for (const line of items) {
        const inBag = store.bag.find(i => i.productId === line.productId && i.tintKey === line.tintKey);
        if (inBag) inBag.qty -= line.qty;
      }
      store.bag = store.bag.filter(item => item.qty > 0);
      persistBag();
      renderBagDrawer();
      showToast('Order saved · ' + orderRef);
      return;
    }
  } catch (error) {
    if (error.status === 401) {
      customer = null;
      closeBagDrawer();
      openAccountDrawer(true);
    } else paymentNotice(error.message);
    return;
  } finally {
    bagItems.inert = submittingOrder = false;
    checkoutBtn.disabled = !store.bag.length;
  }
  store.bag = [];
  persistBag();
  document.getElementById('checkout-btn').disabled = true;
  document.getElementById('checkout-btn-total').textContent = '₹0';

  document.getElementById('bag-items').innerHTML = `
    <div class="bg-steel-gray/25 rounded-[4px] p-6 my-4 text-center space-y-4">
      <div class="font-mono text-[10px] uppercase tracking-[0.2em] muted-text">${testPayment ? 'Test order · No payment taken' : 'Order Confirmed'}</div>
      <h4 class="font-serif text-xl font-normal uppercase tracking-[0.06em] purple-text">${orderRef}</h4>
      <button id="bag-done-btn" type="button" class="px-5 py-2.5 rounded-[4px] bg-iron-gray text-[#E9ECEF] font-mono text-xs uppercase tracking-[0.2em] cursor-pointer">
        Done
      </button>
    </div>
  `;
  document.getElementById('bag-done-btn').addEventListener('click', closeBagDrawer);
});
