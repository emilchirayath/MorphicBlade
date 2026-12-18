// Server-only Razorpay Standard Checkout. All provider amounts are integer paise.
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export function paymentConfig(file) {
  const env = process.env;
  if (env.RAZORPAY_KEY_ID || env.RAZORPAY_KEY_SECRET) {
    return { keyId: env.RAZORPAY_KEY_ID, keySecret: env.RAZORPAY_KEY_SECRET,
      webhookSecret: env.RAZORPAY_WEBHOOK_SECRET, live: env.RAZORPAY_LIVE === 'true' };
  }
  if (!file || !existsSync(file)) return {};
  try {
    const settings = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (settings && typeof settings === 'object' && !Array.isArray(settings)) return settings;
  } catch {}
  console.warn('Check the format of your private razorpay.json file. Checkout is disabled.');
  return {};
}

function signed(key, data, signature) {
  if (!key || typeof signature !== 'string' || !/^[\da-f]{64}$/i.test(signature)) return false;
  const digest = createHmac('sha256', key).update(data).digest();
  return timingSafeEqual(digest, Buffer.from(signature, 'hex'));
}

export function setupPayments({ db, config, publicOrigin, validate, receiptLines, providerFetch = fetch }) {
  const { keyId, keySecret, webhookSecret, live } = config;
  const mode = /^rzp_test_[a-zA-Z0-9]+$/.test(keyId) ? 'test' : 'live';
  const enabled = typeof keySecret === 'string' && !!keySecret.trim() &&
    (mode === 'test' ? live !== true :
      /^rzp_live_[a-zA-Z0-9]+$/.test(keyId) && live === true && !!publicOrigin &&
      typeof webhookSecret === 'string' && !!webhookSecret.trim() && webhookSecret !== keySecret);
  const ready = () => validate(enabled, 'Payments are not available yet. Your bag is unchanged.', 503);
  db.exec([
    'CREATE TABLE IF NOT EXISTS checkouts (',
    'user_id INTEGER NOT NULL REFERENCES users(id), request_id TEXT NOT NULL,',
    'gateway_order TEXT UNIQUE NOT NULL, mode TEXT NOT NULL, amount INTEGER NOT NULL,',
    'lines TEXT NOT NULL, created INTEGER NOT NULL, payment_id TEXT UNIQUE,',
    'shop_order_id INTEGER UNIQUE REFERENCES orders(id), PRIMARY KEY(user_id, request_id))'
  ].join(' '));
  const find = db.prepare('SELECT * FROM checkouts WHERE user_id=? AND request_id=? AND mode=?');
  const byGateway = db.prepare('SELECT * FROM checkouts WHERE gateway_order=? AND mode=?');
  const paid = db.prepare('SELECT o.ref, o.total, c.mode, c.payment_id FROM orders o JOIN checkouts c ON c.shop_order_id=o.id WHERE c.gateway_order=?');
  function receipt(row) {
    const result = paid.get(row.gateway_order);
    if (result) return { paid: true, ref: result.ref, total: result.total, mode: result.mode, currency: 'INR' };
  }
  async function razorpay(path, body) {
    ready();
    let response, data;
    try {
      response = await providerFetch('https://api.razorpay.com/v1/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: 'Basic ' + Buffer.from(keyId + ':' + keySecret).toString('base64'),
          'Content-Type': 'application/json'
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(9500), redirect: 'error'
      });
      data = await response.json();
    } catch {}
    validate(response?.ok && data && typeof data === 'object',
      'Razorpay is unavailable. If you already paid, check Order History before retrying.', 502);
    return data;
  }
  function validPayment(row, payment) {
    validate(payment && /^pay_[a-zA-Z0-9]+$/.test(payment.id) &&
      payment.order_id === row.gateway_order && payment.currency === 'INR' &&
      payment.amount === row.amount && !payment.amount_refunded,
      'Payment details do not match this checkout.', 409);
  }
  // Identical callbacks, webhook retries and status checks all converge on one receipt.
  function record(row, payment) {
    validPayment(row, payment);
    validate(payment.status === 'captured' && payment.captured === true, 'Payment has not been captured.', 409);
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = paid.get(row.gateway_order);
      if (existing) {
        validate(existing.payment_id === payment.id, 'This order was already paid.', 409);
      } else {
        const insert = db.prepare('INSERT INTO orders(user_id,request_id,ref,placed,lines,total) VALUES(?,?,?,?,?,?) ON CONFLICT(ref) DO NOTHING');
        let inserted;
        for (let i = 0; i < 12; i++) {
          const ref = 'MB-' + randomInt(100000, 1000000);
          inserted = insert.run(row.user_id, row.request_id, ref, new Date().toISOString(), row.lines, row.amount / 100);
          if (inserted.changes) break;
        }
        validate(inserted.changes, 'Receipt creation is pending. Check Order History.', 503);
        db.prepare('UPDATE checkouts SET payment_id=?, shop_order_id=? WHERE gateway_order=?')
          .run(payment.id, inserted.lastInsertRowid, row.gateway_order);
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return receipt(row);
  }
  function checkoutDetails(row) {
    return { paid: false, mode, keyId, orderId: row.gateway_order, amount: row.amount, currency: 'INR' };
  }
  function requestFor(user, requestId) {
    validate(typeof requestId === 'string' && /^[a-f0-9-]{36}$/.test(requestId), 'Invalid checkout reference.');
    const row = find.get(user.id, requestId, mode);
    validate(row, 'No such checkout for this account.', 404);
    return row;
  }
  async function status(row) {
    const done = receipt(row);
    if (done) return done;
    const payments = await razorpay('orders/' + row.gateway_order + '/payments');
    validate(Array.isArray(payments.items), 'Could not check payment status.', 502);
    const captured = payments.items.find(p => p.status === 'captured');
    if (captured) return record(row, captured);
    if (payments.items.some(p => p.status === 'authorized')) return { paid: false, pending: true };
    return receipt(row) || checkoutDetails(row);
  }
  const creating = new Map();
  async function start(user, body) {
    const { requestId } = body;
    validate(typeof requestId === 'string' && /^[a-f0-9-]{36}$/.test(requestId), 'Invalid checkout reference.');
    const items = receiptLines(body.items);
    const lines = JSON.stringify(items);
    const amount = items.reduce((sum, i) => sum + i.price * i.qty, 0) * 100;
    validate(Number.isSafeInteger(amount) && amount > 0, 'Check your bag quantities.');
    validate(body.expectedPaise === amount, 'Prices have changed. Reload and review your bag.', 409);
    ready();
    const key = user.id + '/' + requestId;
    if (creating.has(key)) await creating.get(key);
    const existing = find.get(user.id, requestId, mode);
    if (existing) {
      validate(existing.lines === lines, 'The bag has changed. Please review your order.', 409);
      return status(existing);
    }
    validate(!db.prepare('SELECT 1 FROM orders WHERE user_id=? AND request_id=?').get(user.id,requestId) &&
      !db.prepare('SELECT 1 FROM checkouts WHERE user_id=? AND request_id=?').get(user.id,requestId),
      'Please reload the store and start a new checkout.', 409);
    const open = (async () => {
      const order = await razorpay('orders', { amount, currency: 'INR', receipt: randomUUID(), partial_payment: false });
      validate(/^order_[a-zA-Z0-9]+$/.test(order.id) && order.amount === amount &&
        order.currency === 'INR' && order.status === 'created', 'Could not create the payment order.', 502);
      db.prepare('INSERT INTO checkouts(user_id,request_id,gateway_order,mode,amount,lines,created) VALUES(?,?,?,?,?,?,?)')
        .run(user.id,requestId,order.id,mode,amount,lines,Date.now());
      return checkoutDetails(requestFor(user,requestId));
    })();
    creating.set(key,open);
    try { return await open; } finally { creating.delete(key); }
  }
  async function verify(user, body) {
    ready();
    const row = requestFor(user,body.requestId);
    const id = body.razorpay_payment_id;
    validate(typeof id === 'string' && /^pay_[a-zA-Z0-9]+$/.test(id) &&
      body.razorpay_order_id === row.gateway_order &&
      signed(keySecret, row.gateway_order + '|' + id, body.razorpay_signature),
      'Could not verify the payment signature.', 403);
    const existing = paid.get(row.gateway_order);
    if (existing?.payment_id === id) return receipt(row);
    const payment = await razorpay('payments/' + id);
    validate(payment.id === id, 'Payment reference mismatch.', 409);
    validPayment(row, payment);
    if (payment.status === 'authorized') return { paid: false, pending: true };
    return record(row, payment);
  }
  async function webhook(req) {
    ready();
    const parts = [];
    let size = 0;
    for await (const part of req) {
      size += part.length;
      validate(size <= 262144, 'Request too large.', 413);
      parts.push(part);
    }
    const raw = Buffer.concat(parts);
    validate(signed(webhookSecret, raw, req.headers['x-razorpay-signature']), 'Invalid webhook signature.', 403);
    let event;
    try { event = JSON.parse(raw.toString('utf8')); } catch {}
    validate(event?.event, 'Invalid event.');
    if (!['order.paid','payment.captured'].includes(event.event)) return;
    const p = event.payload?.payment?.entity;
    if (!p?.order_id) return;
    const row = byGateway.get(p.order_id,mode);
    if (!row || receipt(row)) return;
    validPayment(row,p);
    // Confirm with this merchant's own API key as well as the webhook signature.
    const confirmed = await razorpay('payments/' + p.id);
    validate(confirmed.id === p.id, 'Payment reference mismatch.', 409);
    record(row, confirmed);
  }
  return { enabled, mode, start, verify, webhook,
    check: (user, body) => status(requestFor(user,body.requestId)) };
}
