import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { makeShop } from './server.mjs';
import { Script } from 'node:vm';
import { pathToFileURL } from 'node:url';
import { catalogue, checkShopData } from './storefront.mjs';

test('Home, spiral, catalogue and each frame have their own linked pages and working assets', async t => {
  const app = await launch();
  t.after(app.stop);
  async function readPage(path, page) {
    const res = await fetch(app.origin + path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), /^text\/html/);
    const html = await res.text();
    assert.match(html, /^<!DOCTYPE html>/i);
    assert.ok(html.includes('data-page="' + page + '"'));
    assert.doesNotMatch(html, /\{\{\w+\}\}/);
    assert.match(html, /href="\/index\.html"/);
    assert.match(html, /id="bag-drawer"/);
    assert.match(html, /id="account-drawer"/);
    assert.equal(html.includes('id="banner-filter-btn"'), page === 'catalogue');
    if (page !== 'catalogue') assert.match(html, /href="\/products\.html"/);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(ids.length,new Set(ids).size, 'Duplicate ID on ' + path);
    const nonce = res.headers.get('content-security-policy').match(/'nonce-([^']+)'/)[1];
    assert.ok([...html.matchAll(/<script\b[^>]*>/g)].every(m => m[0].includes('nonce="' + nonce + '"')));
    const scripts = [];
    for (const [,src] of html.matchAll(/<script [^>]*src="(\/js\/[^"]+)"/g)) {
      const asset = await fetch(app.origin + src);
      assert.equal(asset.status,200,src);
      assert.match(asset.headers.get('content-type'), /^text\/javascript/);
      scripts.push(await asset.text());
    }
    assert.ok(scripts.length >= 4);
    new Script(scripts.join('\n;\n'), {filename: path});
    return html;
  }
  assert.match(await readPage('/', 'home'), /id="hero-explore-btn" href="\/spiral\.html"/);
  await readPage('/index.html', 'home');
  await readPage('/morphicblade-v2.html', 'home');
  const spiral = await readPage('/spiral.html','spiral');
  const featured = JSON.parse(spiral.match(/id="store-data">([\s\S]*?)<\/script>/)[1]).collection;
  assert.ok(spiral.includes('id="spiral-product" href="/products/' + featured.productIds[0] + '.html"'));
  const grid = await readPage('/products.html?shape=shield&sort=desc','catalogue');
  assert.equal([...grid.matchAll(/<article data-frame=/g)].length,catalogue.products.length);
  for (const product of catalogue.products) {
    const path = '/products/' + product.id + '.html';
    assert.ok(grid.includes('href="' + path + '"'));
    const html = await readPage(path,'product');
    assert.ok(html.includes('data-product="' + product.id + '"'));
    assert.ok(html.includes('>' + product.name + '</h1>'));
    assert.ok(html.includes('>₹' + product.price.toLocaleString('en-IN') + '</span>'));
  }
  for (const path of ['/css/style.css','/css/account.css','/fonts/Agnes.otf']) {
    const asset = await fetch(app.origin + path);
    assert.equal(asset.status,200,path);
    assert.ok((await asset.arrayBuffer()).byteLength > 100);
  }
  for (const path of ['/products/unknown.html','/partials/product.html','/storefront.mjs',
                      '/products.json','/collection.json','/data/razorpay.json','/js/../server.mjs']) {
    assert.equal((await fetch(app.origin + path)).status,404,path);
  }
});

test('The featured list can change on refresh without changing the catalogue or product pages', async t => {
  const folder = mkdtempSync(join(tmpdir(),'mb-collection-'));
  t.after(() => rmSync(folder,{recursive:true,force:true}));
  for (const name of ['storefront.mjs','products.json','index.html','spiral.html','products.html','partials','collection.json']) {
    cpSync(join(import.meta.dirname,name),join(folder,name),{recursive:true});
  }
  const {renderPage} = await import(pathToFileURL(join(folder, 'storefront.mjs')).href);
  const list = catalogue.products.map(p => p.id);
  const edit = { name:'New & Limited', productIds:[list.at(-1),list[0]] };
  writeFileSync(join(folder,'collection.json'),JSON.stringify(edit));
  assert.match(renderPage('/'), /New &amp; Limited/);
  const spiral = renderPage('/spiral.html');
  assert.ok(spiral.includes('id="spiral-product" href="/products/' + list.at(-1) + '.html"'));
  assert.deepEqual(JSON.parse(spiral.match(/id="store-data">([\s\S]*?)<\/script>/)[1]).collection,edit);
  assert.equal([...renderPage('/products.html').matchAll(/<article data-frame=/g)].length,list.length);
  const page = '/products/' + list[1] + '.html';
  assert.match(renderPage(page),/id="detail-add-bag-btn"/);
  mkdirSync(join(folder,'products'));
  writeFileSync(join(folder,page.slice(1)), '<h1>Custom {{name}}</h1>');
  assert.ok(renderPage(page).startsWith('<h1>Custom '));
  assert.ok(!renderPage('/products/' + list[0] + '.html').includes('<h1>Custom '));
  for (const productIds of [[], [list[0],list[0]], ['unknown']]) {
    assert.throws(()=>checkShopData(catalogue,{...edit,productIds}), /collection\.json/);
  }
});

const example = { email: 'Alex.Smith+shop@example.com', password: randomUUID() };
const frame = { productId: 'elytra-01', tintKey: 'obsidian', qty: 2 };
const order = () => ({ items: [frame], requestId: randomUUID(), expectedPaise: 400000 });
async function launch(database = ':memory:', options = {}) {
  const gateway = mockGateway();
  const server = makeShop({ database, razorpay:testConfig, providerFetch:gateway.providerFetch, googleClientId: '', googleClientSecret: '', ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function api(path, body, session = {}, override = {}) {
    const headers = { origin, 'content-type': 'application/json', cookie: session.cookie || '',
      'x-session-key': session.key || '', ...override };
    const r = await fetch(origin + '/api/' + path, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) });
    const data = await r.json();
    const setCookie = r.headers.get('set-cookie');
    return { status: r.status, data, setCookie, cookie: setCookie?.split(';')[0], key: data.user?.sessionKey };
  }
  const stop = async () => { server.close(); await once(server, 'close'); };
  return { api, origin, stop, gateway };
}

// Simulated Razorpay transport for tests only. No real keys or network calls.
const testConfig = { keyId: 'rzp_test_fixture', keySecret: randomUUID(), webhookSecret: randomUUID() };
const sign = (text,key=testConfig.keySecret) => createHmac('sha256',key).update(text).digest('hex');
function mockGateway() {
  const orders = new Map(), payments = new Map();
  function approve(orderId, overrides={}) {
    const id = 'pay_' + randomUUID().replaceAll('-','');
    const original = orders.get(orderId);
    const payment = { id, order_id:orderId, amount:original.amount, currency:'INR', captured:true, status:'captured', ...overrides };
    payments.set(id,payment);
    const response = { razorpay_order_id:orderId, razorpay_payment_id:id, razorpay_signature:sign(orderId+'|'+id) };
    return { response, payment };
  }
  async function providerFetch(url, options) {
    assert.equal(options.headers.Authorization, 'Basic '+Buffer.from(testConfig.keyId+':'+testConfig.keySecret).toString('base64'));
    assert.equal(new URL(url).origin,'https://api.razorpay.com');
    if (url.endsWith('/v1/orders') && options.method==='POST') {
      const body = JSON.parse(options.body);
      assert.equal(body.currency,'INR');
      assert.equal(body.partial_payment,false);
      assert.ok(Number.isSafeInteger(body.amount));
      const data = { ...body, status:'created', id:'order_'+randomUUID().replaceAll('-','') };
      orders.set(data.id,data);
      return Response.json(data);
    }
    assert.equal(options.method,'GET');
    const segments = new URL(url).pathname.split('/');
    if (segments[2]==='payments') {
      const payment=payments.get(segments[3]);
      return Response.json(payment || {},{status:payment?200:404});
    }
    assert.equal(segments[4],'payments');
    return Response.json({items:[...payments.values()].filter(p=>p.order_id===segments[3])});
  }
  return {orders,payments,approve,providerFetch};
}

async function buy(app, customer, cart = order()) {
  const prepared = await app.api('checkout',cart,customer);
  assert.equal(prepared.status,200);
  if (prepared.data.paid) return prepared;
  const {response} = app.gateway.approve(prepared.data.orderId);
  return app.api('checkout/verify',{requestId:cart.requestId,...response},customer);
}

test('Payment configuration fails closed and the old checkout cannot create unpaid orders',async t=>{
  for(const razorpay of [{}, {...testConfig, keyId:'rzp_live_unconfigured'}, {...testConfig, keyId:'rzp_live_withoutHTTPS', live:true}]) {
    const app = await launch(':memory:',{razorpay}); t.after(app.stop);
    const login = await app.api('continue',example);
    assert.equal((await app.api('checkout',order(),login)).status,503);
    assert.equal((await app.api('orders',order(),login)).status,405);
    assert.equal(app.gateway.orders.size,0);
    assert.deepEqual((await app.api('orders',null,login)).data.orders,[]);
  }
});

test('INR checkout rejects wrong amounts, wrong owners and invalid signatures, and waits for capture',async t=>{
  const app=await launch(); t.after(app.stop);
  const {api,gateway}=app;
  const user=await api('continue',example);
  const other=await api('continue',{...example,email:'other@example.com'});
  const cart=order();
  assert.equal((await api('checkout',{...cart,expectedPaise:1},user)).status,409);
  const [one,two]=await Promise.all([api('checkout',cart,user),api('checkout',cart,user)]);
  assert.equal(one.data.orderId,two.data.orderId);
  assert.equal(gateway.orders.size,1);
  assert.equal(one.data.amount,400000);
  assert.equal(one.data.currency,'INR');
  assert.equal(one.data.mode,'test');
  assert.equal(JSON.stringify(one.data).includes(testConfig.keySecret),false);
  const {payment,response}=gateway.approve(one.data.orderId,{captured:false,status:'authorized'});
  const proof={requestId:cart.requestId,...response};
  assert.equal((await api('checkout/verify',proof,other)).status,404);
  assert.equal((await api('checkout/verify',{...proof,razorpay_signature:'0'.repeat(64)},user)).status,403);
  assert.equal((await api('checkout/verify',{...proof,razorpay_order_id:'order_other'},user)).status,403);
  assert.equal((await api('checkout/verify',proof,user)).data.pending,true);
  assert.equal((await api('checkout/status',cart,user)).data.pending,true);
  Object.assign(payment,{status:'captured',captured:true});
  for(const [field,bad] of [['amount',10],['currency','USD'],['order_id','order_other'],['amount_refunded',100],['captured',false]]) {
    const saved=payment[field];payment[field]=bad;
    assert.equal((await api('checkout/verify',proof,user)).status,409);
    payment[field]=saved;
  }
  assert.equal((await api('orders',null,user)).data.orders.length,0);
  const confirmed=await api('checkout/verify',proof,user);
  assert.equal(confirmed.data.paid,true);
  assert.equal(confirmed.data.total,4000);
  assert.deepEqual((await api('checkout/verify',proof,user)).data,confirmed.data);
  assert.deepEqual((await api('checkout/status',cart,user)).data,confirmed.data);
  assert.equal((await api('orders',null,user)).data.orders.length,1);
});

test('Signed webhooks record captured INR orders exactly once without a browser callback',async t=>{
  const app=await launch(); t.after(app.stop);
  const {api,gateway}=app;
  const user=await api('continue',example);
  const cart=order();
  const checkout=await api('checkout',cart,user);
  const {payment}=gateway.approve(checkout.data.orderId);
  const raw=JSON.stringify({event:'payment.captured',payload:{payment:{entity:payment}}},null,2);
  const hook=(body,signature)=>fetch(app.origin+'/api/razorpay/webhook',{method:'POST',body,
    headers:{'Content-Type':'application/json','X-Razorpay-Signature':signature}});
  const signature=sign(raw,testConfig.webhookSecret);
  assert.equal((await hook(raw+' ',signature)).status,403);
  assert.equal((await hook(raw,sign(raw))).status,403);
  assert.equal((await api('orders',null,user)).data.orders.length,0);
  const replies=await Promise.all([hook(raw,signature),hook(raw,signature)]);
  assert.ok(replies.every(r=>r.status===200));
  const history=(await api('orders',null,user)).data.orders;
  assert.equal(history.length,1);
  assert.equal(history[0].currency,'INR');
  assert.equal(history[0].mode,'test');
  assert.equal(history[0].ref,(await api('checkout',cart,user)).data.ref);
  assert.equal(gateway.orders.size,1);
});


test('The original Continue form creates and authenticates accounts with an eight-character minimum', async t => {
  const app = await launch(); t.after(app.stop);
  const { api } = app;
  const html = await (await fetch(app.origin)).text();
  const form = html.match(/<div id="account-signed-out-view"[\s\S]*?<\/form>/)[0];
  assert.match(form, /Login \/ Create Account/);
  assert.match(form, /type="password"[^>]+minlength="8"/);
  assert.match(form, />Continue<\/button>[\s\S]+>OR<[\s\S]+Continue With Google/);
  const data = JSON.parse(html.match(/id="store-data">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.products.length,6);
  assert.ok(data.products.every(p=>p.price === 2000));
  const main = await (await fetch(app.origin+'/js/main.js')).text();
  assert.ok(main.includes("value.toLocaleString('en-IN')"));
  assert.ok(html.includes('₹0'));
  assert.equal(form.match(/<input /g).length, 2);
  assert.equal(form.match(/<button /g).length, 2);
  assert.doesNotMatch(html, /Continue With Apple|Track My Order|auth-switch|toggle-password/i);
  const account = {email: 'eight@example.com', password: randomUUID().slice(0,8)};
  assert.equal((await api('continue', {...account,password:'1234567'})).status,400);
  const created = await api('continue',account);
  assert.equal(created.status,200);
  const receipt = await buy(app,created);
  await api('logout',{},created);
  assert.equal((await api('continue',{...account,password:'wrong-password'})).status,401);
  const login = await api('continue',account);
  assert.equal(login.status,200);
  assert.equal((await api('orders',null,login)).data.orders[0].ref,receipt.data.ref);
  assert.equal((await api('google/start',{})).status,503);
});

test('Google callback binds the browser, rejects replay, and isolates password accounts (simulated provider)', async t => {
  let profile = { email: 'google@example.com', sub: 'provider-user-id', email_verified: true };
  const app = await launch(':memory:', {
    googleClientId: 'test-client', googleClientSecret: 'test-secret',
    googleFetch: async (url, options) => {
      if (url === 'https://oauth2.googleapis.com/token') {
        assert.equal(options.body.get('code'), 'sample-code');
        assert.equal(options.body.get('code_verifier').length,64);
        return Response.json({access_token:'test-token'});
      }
      assert.equal(url,'https://openidconnect.googleapis.com/v1/userinfo');
      assert.equal(options.headers.Authorization,'Bearer test-token');
      return Response.json(profile);
    }
  }); t.after(app.stop);
  const start = async () => {
    const login = await app.api('google/start',{});
    const url = new URL(login.data.url);
    assert.equal(url.origin,'https://accounts.google.com');
    assert.equal(url.searchParams.get('redirect_uri'),app.origin+'/api/google/callback');
    assert.equal(url.searchParams.get('code_challenge_method'),'S256');
    assert.equal(login.data.url.includes('test-secret'),false);
    const target = url.searchParams.get('redirect_uri')+'?code=sample-code&state='+url.searchParams.get('state');
    return (cookie=login.cookie) => fetch(target,{headers:{cookie},redirect:'manual'});
  };
  const complete=await start();
  assert.equal((await complete('')).headers.get('location'),'/#mb-google-failed');
  const success=await complete();
  assert.equal(success.headers.get('location'),'/#mb-google-ok');
  const cookie=success.headers.getSetCookie()[0].split(';')[0];
  const session=await app.api('session',null,{cookie});
  assert.equal(session.data.user.email,profile.email);
  assert.equal((await complete()).headers.get('location'),'/#mb-google-failed');
  const firstOrder=await buy(app,{cookie,key:session.key});
  const again=await (await start())();
  const secondCookie=again.headers.getSetCookie()[0].split(';')[0];
  const otherSession=await app.api('session',null,{cookie:secondCookie});
  const orders=await app.api('orders',null,{cookie:secondCookie,key:otherSession.key});
  assert.equal(orders.data.orders[0].ref,firstOrder.data.ref);
  await app.api('continue',example);
  profile = {email:example.email,sub:'other-id',email_verified:true};
  assert.equal((await (await start())()).headers.get('location'),'/#mb-google-password');
  profile.email_verified=false;
  assert.equal((await (await start())()).headers.get('location'),'/#mb-google-failed');
});

test('Registration, password checks, login, and logout', async t => {
  const app = await launch(); t.after(app.stop);
  const { api } = app;
  assert.equal((await api('register', { ...example, password:'1234567' })).status, 400);
  const first = await api('register', example);
  assert.equal(first.status, 200);
  assert.equal(first.data.user.email, example.email.toLowerCase());
  assert.match(first.setCookie, /HttpOnly/);
  assert.match(first.setCookie, /SameSite=Lax/);
  assert.equal((await api('register', { ...example, email: example.email.toLowerCase() })).status, 409);
  assert.equal((await api('login', { ...example, password: randomUUID() })).status, 401);
  assert.equal((await api('login', { ...example, email: 'other@example.com' })).status, 401);
  assert.equal((await api('session', null, first)).key, first.key);
  assert.equal((await api('logout', {}, first)).status, 200);
  assert.equal((await api('session', null, first)).data.user, null);
  assert.equal((await api('orders', null, first)).status, 401);
  const login = await api('login', example);
  assert.equal(login.status, 200);
  assert.notEqual(first.cookie, login.cookie);
});

test('An order belongs only to its customer and uses catalogue prices and tint labels', async t => {
  const app = await launch(); t.after(app.stop);
  const { api } = app;
  const a = await api('register', example);
  const b = await api('register', { email: 'second@example.com', password: randomUUID() });
  assert.equal((await api('checkout', order())).status, 401);
  const purchase = order();
  purchase.price = 1;
  purchase.userId = 2;
  purchase.items = [{ ...frame, price: 0 }, { productId: 'elytra-06', tintKey: 'plum', qty: 1 }];
  purchase.expectedPaise = 600000;
  const placed = await buy(app,a,purchase);
  assert.equal(placed.status, 200);
  assert.equal(placed.data.total, 6000);
  assert.match(placed.data.ref, /^MB-[1-9][0-9]{5}$/);
  assert.deepEqual((await api('checkout', purchase, a)).data, placed.data);
  assert.equal((await api('checkout', { ...purchase, items:[frame] }, a)).status, 409);
  const history = (await api('orders', null, a)).data.orders;
  assert.equal(history.length, 1);
  assert.equal(history[0].ref, placed.data.ref);
  assert.equal(history[0].items[0].name, '[ ELYTRA ] 01 Shield');
  assert.equal(history[0].items[0].qty, 2);
  assert.equal(history[0].items[1].tint, 'Plum');
  assert.deepEqual((await api('orders?userId=1', null, b)).data.orders, []);
  assert.equal((await api('checkout', purchase, {cookie: b.cookie, key: a.key})).status, 401);
  assert.equal((await api('checkout', order(), b)).status, 200);
  assert.equal((await api('orders', null, a)).data.orders.length, 1);
});

test('Bad requests leave history unchanged and private files cannot be downloaded', async t => {
  const app = await launch(); t.after(app.stop);
  const { api } = app;
  const a = await api('register', example);
  for (const items of [[], [null], [frame,frame], [{ ...frame, tintKey: 'bone' }],
    [{ ...frame, productId: 'no-such-frame' }], ...[Number.MAX_SAFE_INTEGER,0,-2,1.5,'1'].map(qty => [{...frame, qty}])]) {
    assert.equal((await api('checkout', { items, requestId:randomUUID() }, a)).status, 400);
  }
  assert.equal((await api('checkout', order(), a, {origin:'https://example.com'})).status, 403);
  assert.equal((await api('checkout', order(), a, {'content-type':'text/plain'})).status, 415);
  assert.equal((await api('orders', null, a)).data.orders.length, 0);
  assert.equal((await fetch(app.origin + '/data/shop.sqlite')).status, 404);
  assert.equal((await fetch(app.origin + '/data/razorpay.json')).status, 404);
  assert.equal((await fetch(app.origin + '/payments.mjs')).status, 404);
  assert.equal((await fetch(app.origin + '/server.mjs')).status, 404);
  const home = await fetch(app.origin);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /script-src 'nonce-/);
  const html = await home.text();
  assert.match(html, /id="account-active-name"/);
  assert.match(html, /id="order-list"/);
  assert.doesNotMatch(html, /guest@|Math\.random\(\) \* 900000/);
});

test('Downloaded Google web credentials enable the correct redirect without exposing the secret', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'mb-google-test-'));
  let app;
  try {
    const file = join(temp, 'google-client.json');
    const web = { client_id:'sample.apps.googleusercontent.com', client_secret:randomUUID() };
    writeFileSync(file,JSON.stringify({web}));
    app = await launch(':memory:', {googleClientFile:file});
    const start = await app.api('google/start',{});
    assert.equal(start.status,200);
    const url = new URL(start.data.url);
    assert.equal(url.searchParams.get('client_id'), web.client_id);
    assert.equal(url.searchParams.get('redirect_uri'),app.origin+'/api/google/callback');
    assert.equal(start.data.url.includes(web.client_secret),false);
    assert.equal((await fetch(app.origin+'/data/google-client.json')).status,404);
    assert.equal((await (await fetch(app.origin)).text()).includes(web.client_secret),false);
  } finally {
    if (app) await app.stop();
    rmSync(temp,{recursive:true,force:true});
  }
});

test('Restart, pagination, expiry, and sign-in on a new device', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'mb-test-'));
  const file = join(temp, 'test.sqlite');
  let app;
  try {
    app = await launch(file);
    const a = await app.api('register', example);
    let latest;
    for (let i = 0; i < 12; i++) latest = await buy(app,a);
    await app.stop(); app = null;
    assert.equal(readFileSync(file).includes(Buffer.from(example.password)), false);
    const db = new DatabaseSync(file);
    assert.equal(db.prepare('SELECT length(hash) AS size FROM users').get().size, 32);
    // An old checkout could save a USD demo without collecting any money.
    db.prepare('INSERT INTO orders(user_id,request_id,ref,placed,lines,total) VALUES (1,?,?,?,?,?)')
      .run(randomUUID(),'MB-OLDDEMO',new Date().toISOString(),'[]',380);
    db.close();
    app = await launch(file,{razorpay:{}});
    assert.deepEqual((await app.api('orders',null,a)).data.orders,[]);
    await app.stop(); app = null;
    app = await launch(file);
    const page = (await app.api('orders', null, a)).data;
    assert.equal(page.orders.length, 10);
    assert.equal(page.orders[0].ref, latest.data.ref);
    const older = (await app.api('orders?before=' + page.next, null, a)).data;
    assert.equal(older.orders.length, 2);
    assert.equal(older.next, null);
    assert.equal(new Set([...page.orders, ...older.orders].map(o => o.ref)).size, 12);
    const otherDevice = await app.api('login', example);
    assert.deepEqual((await app.api('orders', null, otherDevice)).data, page);
    const inspect = new DatabaseSync(file);
    inspect.exec('UPDATE sessions SET expires = 0'); inspect.close();
    assert.equal((await app.api('orders', null, a)).status, 401);
  } finally {
    if (app) await app.stop();
    rmSync(temp, { recursive: true, force: true });
  }
});
