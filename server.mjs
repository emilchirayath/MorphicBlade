// Run with Node.js 24.7+ using "node server.mjs". No npm dependencies.
import { renderPage, publicAsset, catalogue, products } from './storefront.mjs';
import { paymentConfig, setupPayments } from './payments.mjs';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { argon2, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const dir = fileURLToPath(new URL('.', import.meta.url));
const cookieName = 'mb_session';
const lifetime = 7 * 86400;
const token = () => randomBytes(32).toString('hex');
const sha = value => createHash('sha256').update(value).digest('hex');
const dummySalt = randomBytes(16);
const derive = promisify(argon2);
function passwordHash(message, nonce) {
  return derive('argon2id', { message, nonce, memory: 32768, passes: 3, parallelism: 1, tagLength: 32 });
}
class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function validate(condition, message, code = 400) {
  if (!condition) throw new Problem(code, message);
}

async function parseBody(req) {
  validate(req.headers['content-type']?.split(';')[0].trim() === 'application/json', 'JSON required.', 415);
  let size = 0;
  const chunks = [];
  for await (const part of req) {
    size += part.length;
    validate(size <= 16384, 'Request too large.', 413);
    chunks.push(part);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
  validate(body && typeof body === 'object' && !Array.isArray(body), 'Invalid request.');
  return body;
}

function receiptLines(items) {
  validate(Array.isArray(items) && items.length && items.length <= 18, 'Check your bag and try again.');
  const variants = new Set();
  return items.map(item => {
    const p = products.get(item?.productId);
    validate(p && p.tints.includes(item.tintKey), 'This frame or tint is unavailable.');
    const variant = p.id + '/' + item.tintKey;
    validate(!variants.has(variant), 'Please combine duplicate items.');
    variants.add(variant);
    validate(Number.isSafeInteger(item.qty) && item.qty >= 1 && Number.isSafeInteger(p.price * item.qty), 'Check your quantity and try again.');
    return {
      productId: p.id, name: p.name.split(' : ')[0], tintKey: item.tintKey,
      tint: item.tintKey === p.tints[0] && p.name.includes(' : ') ? p.name.split(' : ')[1] : catalogue.tints[item.tintKey].label,
      qty: item.qty, price: p.price
    };
  });
}

export function makeShop({ database, publicOrigin, googleClientFile, razorpay, providerFetch,
  googleClientId = process.env.GOOGLE_CLIENT_ID,
  googleClientSecret = process.env.GOOGLE_CLIENT_SECRET, googleFetch = fetch } = {}) {
  if (publicOrigin && (!publicOrigin.startsWith('https://') || new URL(publicOrigin).origin !== publicOrigin)) {
    throw Error('PUBLIC_ORIGIN must be the exact HTTPS origin, without a path or trailing slash.');
  }
  if (!database) {
    const home = resolve(process.env.MB_DATA_DIR || join(dir, 'data'));
    mkdirSync(home, { recursive: true, mode: 0o700 });
    database = join(home, 'shop.sqlite');
    razorpay ??= paymentConfig(join(home, 'razorpay.json'));
    googleClientFile ??= join(home, 'google-client.json');
  }
  // A downloaded Google Web application JSON can stay in the private data directory.
  if (!googleClientId && !googleClientSecret && googleClientFile && existsSync(googleClientFile)) {
    try {
      const { web } = JSON.parse(readFileSync(googleClientFile, 'utf8').replace(/^\uFEFF/, ''));
      if (typeof web?.client_id !== 'string' || typeof web?.client_secret !== 'string') throw Error();
      googleClientId = web.client_id.trim();
      googleClientSecret = web.client_secret.trim();
    } catch {
      console.warn('Cannot read the Google credentials. Use the JSON from a Web application OAuth client.');
    }
  }
  const db = new DatabaseSync(database);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL;');
  db.exec([
    'CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, hash BLOB NOT NULL);',
    'CREATE TABLE IF NOT EXISTS google_accounts (subject TEXT PRIMARY KEY, user_id INTEGER UNIQUE NOT NULL REFERENCES users(id));',
    'CREATE TABLE IF NOT EXISTS google_requests (state TEXT PRIMARY KEY, binding TEXT NOT NULL, expires INTEGER NOT NULL);',
    'CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);',
    'CREATE INDEX IF NOT EXISTS expiry_idx ON sessions(expires);',
    'CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), request_id TEXT NOT NULL, ref TEXT UNIQUE NOT NULL, placed TEXT NOT NULL, lines TEXT NOT NULL, total INTEGER NOT NULL, UNIQUE(user_id, request_id));',
    'CREATE INDEX IF NOT EXISTS history_idx ON orders(user_id, id DESC);'
  ].join('\n'));
  const payments = setupPayments({ db, config: razorpay ?? {}, publicOrigin, validate, receiptLines, providerFetch });
  const attempts = new Map();
  function limit(key, max) {
    const now = Date.now();
    if (attempts.size > 3000) {
      for (const [name, bucket] of attempts) if (bucket.until <= now) attempts.delete(name);
    }
    let bucket = attempts.get(key);
    if (!bucket || bucket.until <= now) {
      bucket = { count: 0, until: now + 10 * 60000 };
      attempts.set(key, bucket);
    }
    validate(++bucket.count <= max, 'Too many attempts. Try again in 10 minutes.', 429);
  }
  async function authenticate(body, action, address) {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = body.password;
    validate(email.length <= 254 && /^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/.test(email), 'Enter a valid email address.');
    validate(typeof password === 'string' && password.length <= 256 && [...password].length >= 8 && password.trim(), 'Use 8 to 256 characters for your password.');
    limit('ip:' + address, 60);
    limit('account:' + email, 12);
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (action === '/api/register' || (action === '/api/continue' && !user)) {
      const salt = randomBytes(16);
      const hash = await passwordHash(password, salt);
      const result = db.prepare('INSERT INTO users(email, salt, hash) VALUES (?,?,?) ON CONFLICT(email) DO NOTHING').run(email, salt, hash);
      validate(result.changes, 'Could not create this account. Try signing in or use another email.', 409);
      return { id: result.lastInsertRowid, email };
    }
    const hash = await passwordHash(password, user?.salt ?? dummySalt);
    validate(user && timingSafeEqual(user.hash, hash), 'Incorrect email or password.', 401);
    attempts.delete('account:' + email);
    return user;
  }
  const cookie = (secret, seconds) => cookieName + '=' + secret +
    '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + seconds + (publicOrigin ? '; Secure' : '');
  function current(digest) {
    return db.prepare('SELECT u.id, u.email FROM sessions s JOIN users u ON s.user_id = u.id WHERE s.digest = ? AND s.expires > ?').get(digest, Date.now());
  }
  const identity = (user, digest) => user ? { email: user.email, sessionKey: sha('checkout/' + digest) } : null;
  function newSession(account, previous, res, extraCookies = []) {
    const secret = token();
    const digest = sha(secret);
    db.prepare('DELETE FROM sessions WHERE digest = ? OR expires <= ?').run(previous, Date.now());
    db.prepare('INSERT INTO sessions(digest, user_id, expires) VALUES (?,?,?)').run(digest, account.id, Date.now() + lifetime * 1000);
    res.setHeader('Set-Cookie', [cookie(secret, lifetime), ...extraCookies]);
    return identity(account, digest);
  }
  const googleCookie = (value, seconds) => 'mb_google=' + value +
    '; Path=/api/google; HttpOnly; SameSite=Lax; Max-Age=' + seconds + (publicOrigin ? '; Secure' : '');
  const callback = origin => origin + '/api/google/callback';
  function startGoogle(origin, res) {
    validate(googleClientId && googleClientSecret, 'Google sign-in is not configured. Please use email and password.', 503);
    const state = token(), verifier = token();
    db.prepare('DELETE FROM google_requests WHERE expires <= ?').run(Date.now());
    db.prepare('INSERT INTO google_requests VALUES (?,?,?)').run(state, sha(verifier), Date.now() + 600000);
    res.setHeader('Set-Cookie', googleCookie(verifier, 600));
    const params = new URLSearchParams({
      client_id: googleClientId, redirect_uri: callback(origin), response_type: 'code',
      scope: 'openid email', state, code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url')
    });
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + params;
  }
  async function finishGoogle(origin, req, url) {
    const verifier = req.headers.cookie?.match(/(?:^|;\s*)mb_google=([0-9a-f]{64})(?:;|$)/)?.[1];
    const code = url.searchParams.get('code'), state = url.searchParams.get('state');
    if (!googleClientId || !googleClientSecret || !verifier || !state) return null;
    const used = db.prepare('DELETE FROM google_requests WHERE state = ? AND binding = ? AND expires > ?')
      .run(state, sha(verifier), Date.now());
    if (!used.changes || !code) return null;
    const exchange = await googleFetch('https://oauth2.googleapis.com/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({ code, code_verifier: verifier, grant_type: 'authorization_code',
        client_id: googleClientId, client_secret: googleClientSecret, redirect_uri: callback(origin) })
    });
    if (!exchange.ok) return null;
    const { access_token } = await exchange.json();
    if (!access_token) return null;
    const profile = await googleFetch('https://openidconnect.googleapis.com/v1/userinfo', {
      redirect: 'error', signal: AbortSignal.timeout(10000), headers: { Authorization: 'Bearer ' + access_token }
    });
    if (!profile.ok) return null;
    const info = await profile.json();
    if (info.email_verified !== true || !info.sub || typeof info.sub !== 'string' || typeof info.email !== 'string') return null;
    const email = info.email.toLowerCase();
    // Bind to Google's stable subject. Never merge a password account on email alone.
    const known = db.prepare('SELECT u.id, u.email FROM users u JOIN google_accounts g ON g.user_id = u.id WHERE g.subject = ?').get(info.sub);
    if (known) return known;
    if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) return 'password';
    db.exec('BEGIN IMMEDIATE');
    try {
      const created = db.prepare('INSERT INTO users(email,salt,hash) VALUES(?,?,?)').run(email, randomBytes(16), randomBytes(32));
      db.prepare('INSERT INTO google_accounts VALUES(?,?)').run(info.sub, created.lastInsertRowid);
      db.exec('COMMIT');
      return { id: created.lastInsertRowid, email };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
  function orders(userId, before) {
    // Legacy demo rows have no captured payment and cannot be shown as INR purchases.
    const rows = db.prepare('SELECT o.id, o.ref, o.placed, o.lines, o.total, c.mode FROM orders o JOIN checkouts c ON c.shop_order_id=o.id WHERE o.user_id=? AND o.id<? AND c.mode=? AND c.payment_id IS NOT NULL ORDER BY o.id DESC LIMIT 11')
      .all(userId, before, payments.mode);
    const page = rows.slice(0, 10);
    return {
      orders: page.map(row => ({ ref: row.ref, mode: row.mode, currency: 'INR', placed: row.placed, items: JSON.parse(row.lines), total: row.total })),
      next: rows.length > page.length ? page.at(-1).id : null
    };
  }
  const server = createServer(async (req, res) => {
    const json = (body, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      const origin = publicOrigin || 'http://127.0.0.1:' + server.address().port;
      validate(req.headers.host === new URL(origin).host, 'Invalid host.', 403);
      const url = new URL(req.url, origin);
      const path = url.pathname;
      const html = req.method === 'GET' ? renderPage(path) : null;
      if (html !== null) {
        const nonce = token();
        res.setHeader('Content-Security-Policy',
          "default-src 'self'; script-src 'nonce-" + nonce + "' https://checkout.razorpay.com; frame-src https://*.razorpay.com https://*.razorpay.in; connect-src 'self' https://*.razorpay.com https://*.razorpay.in; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: https://*.razorpay.com https://*.razorpay.in; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; object-src 'none'");
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(html.replaceAll('<script', '<script nonce="' + nonce + '"'));
      }
      const asset = req.method === 'GET' ? publicAsset(path) : null;
      if (asset) {
        res.writeHead(200, { 'Content-Type': asset.type });
        return res.end(asset.body);
      }
      if (path === '/favicon.ico') { res.writeHead(204); return res.end(); }
      validate(path.startsWith('/api/'), 'Not found.', 404);
      const secret = req.headers.cookie?.match(/(?:^|;\s*)mb_session=([0-9a-f]{64})(?:;|$)/)?.[1];
      const digest = sha(secret || '');
      const post = req.method === 'POST';
      validate(post || req.method === 'GET', 'Method unavailable.', 405);
      if (post && path === '/api/razorpay/webhook') {
        await payments.webhook(req);
        return json({ received: true });
      }
      if (post) validate(req.headers.origin === origin, 'Please reload this page and try again.', 403);
      const body = post ? await parseBody(req) : null;
      const user = current(digest);
      if (!post && path === '/api/session') return json({ user: identity(user, digest) });
      if (post && ['/api/continue', '/api/login', '/api/register'].includes(path)) {
        const account = await authenticate(body, path, req.socket.remoteAddress);
        return json({ user: newSession(account, digest, res) });
      }
      if (post && path === '/api/google/start') {
        limit('google:' + req.socket.remoteAddress, 60);
        return json({ url: startGoogle(origin, res) });
      }
      if (!post && path === '/api/google/callback') {
        const account = await finishGoogle(origin, req, url).catch(() => null);
        const result = !account ? 'failed' : account === 'password' ? 'password' : 'ok';
        const clear = googleCookie('', 0);
        if (result === 'ok') newSession(account, digest, res, [clear]);
        else res.setHeader('Set-Cookie', clear);
        res.writeHead(303, { Location: '/#mb-google-' + result });
        return res.end();
      }
      if (post && path === '/api/logout') {
        db.prepare('DELETE FROM sessions WHERE digest = ?').run(digest);
        res.setHeader('Set-Cookie', cookie('', 0));
        return json({ user: null });
      }
      validate(user, 'Sign in to continue.', 401);
      validate(req.headers['x-session-key'] === identity(user, digest).sessionKey, 'Your session changed. Sign in again to continue.', 401);
      if (post && path === '/api/checkout') {
        limit('checkout:' + user.id, 60);
        return json(await payments.start(user, body));
      }
      if (post && path === '/api/checkout/verify') return json(await payments.verify(user, body));
      if (post && path === '/api/checkout/status') {
        limit('status:' + user.id, 120);
        return json(await payments.check(user, body));
      }
      if (path === '/api/orders') {
        validate(!post, 'Use verified checkout to place an order.', 405);
        const before = Number(url.searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
        validate(Number.isSafeInteger(before) && before > 0, 'Invalid order page.');
        return json(orders(user.id, before));
      }
      throw new Problem(404, 'Not found.');
    } catch (error) {
      if (error instanceof Problem) return json({ error: error.message }, error.status);
      console.error('Request failed:', error.code || error.name);
      if (!res.headersSent) json({ error: 'The store is unavailable. Please try again.' }, 500);
      else res.end();
    }
  });
  server.paymentMode = payments.enabled ? payments.mode : 'disabled';
  server.on('close', () => db.close());
  return server;
}

if (import.meta.main) {
  const publicOrigin =
    process.env.PUBLIC_ORIGIN ||
    (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : undefined);
  const server = makeShop({ publicOrigin });
  const port = Number(process.env.PORT || 4177);
  server.listen(port, '0.0.0.0', () => {
    const url = publicOrigin || 'http://127.0.0.1:' + server.address().port + '/';
    console.log('Razorpay mode:', server.paymentMode);
    console.log('MORPHICBLADE   ' + url + '\nPress Ctrl+C to stop the store.');
    if (process.argv.includes('--open') && process.platform === 'win32' && !publicOrigin) {
      spawn('explorer.exe', [url], { windowsHide: true, stdio: 'ignore' }).unref();
    }
  });
}
