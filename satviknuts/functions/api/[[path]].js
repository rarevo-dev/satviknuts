// Satvik Nuts – store + admin API for Cloudflare Pages Functions + D1.
// The D1 database must be bound to this Pages project with the variable name  DB.
// Tables are created automatically on the first request.

const CATS = { ep: 'Energy Powders', ns: 'Nuts & Seeds', nb: 'Nuts & Berries', df: 'Dried Fruits', pd: 'Premium Dry Fruits', sb: 'Special Blends' };
const STEPS = ['Order Placed', 'Order Confirmed', 'Processing', 'Packed', 'Shipped', 'Out for Delivery', 'Delivered'];
const IMG_RE = /^\/(uploads|images)\/[\w\-./]+$/;
const r2 = n => Math.round(n * 100) / 100;
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const now = () => new Date().toISOString();

/* ---------- responses ---------- */
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });
const fail = (msg, status = 400) => json({ error: msg }, status);
class HttpError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

/* ---------- crypto helpers (Web Crypto) ---------- */
const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const randHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const b64u = s => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => atob(s.replace(/-/g, '+').replace(/_/g, '/'));
async function hashPw(pw, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 }, key, 256));
}
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)))));
}
const safeEq = (a, b) => { a = String(a); b = String(b); if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };

/* ---------- first-run data ---------- */
async function seed(env) {
  const P = '/images/products/', U = n => `/images/ui/a${n}.jpg`;
  const mixI = ['Kaaju', 'Badam', 'Pista', 'Apricot', 'Cherry', 'Black Currant', 'Blueberries', 'Kiwi', 'Yellow Kishmish', 'Cranberries', 'Black Kishmish'];
  const ep = ['Kaaju', 'Badam', 'Pista', 'Saunf', 'Khus Khus', 'Watermelon Seeds', 'Mishri', 'Elaichi', 'Pumpkin Seeds', 'Sunflower Seeds', 'Chia Seeds'];
  const L = [
    ['Energy Powder', 'ep', ep, '', P + 'energy-powder.jpg'], ['Kesar Energy Powder', 'ep', ['Kesar', ...ep], '', P + 'energy-powder.jpg'],
    ['Mix Nuts (Nuts and Berries)', 'nb', mixI, '', P + 'mixnuts.jpg'], ['Roasted Mix Nuts (Nuts and Berries)', 'nb', mixI, '', P + 'mixnuts.jpg'],
    ['Energy Mix Powder – Chocolate', 'ep', ['Kaju', 'Badam', 'Pista', 'Khus Khus', 'Watermelon Seeds', 'Pumpkin Seeds', 'Sunflower Seeds', 'Mishri', 'Cocoa Powder'], '', P + 'cocoa-energy-powder.jpg'],
    ['Berry Mix', 'nb', ['Dried Blueberries', 'Dried Cherries', 'Dried Cranberry Whole', 'Dried Cranberry Sliced', 'Dried Kiwi', 'Dried Black Currants', 'Dried Strawberry', 'Dried Apricot'], 'Top Notch Quality', P + 'berry-mix.jpg'],
    ['Cashew Nuts', 'ns', [], '', P + 'cashew.jpg'], ['Cashew Jumbo', 'ns', [], 'Jumbo Selection', P + 'cashew.jpg'],
    ['Almonds', 'ns', [], '', P + 'almonds.jpg'], ['Almonds Jumbo', 'ns', [], 'Jumbo Selection', P + 'almonds.jpg'],
    ['Walnuts (Akhrot)', 'ns', [], '', P + 'walnuts.jpg'], ['Pista (Unsalted)', 'ns', [], '', P + 'pista.jpg'],
    ['Dried BlueBerry Plum', 'df', [], '', U(2)], ['Dried Apricot', 'df', [], '', U(8)], ['Dried Kiwi', 'df', [], '', U(8)], ['Dried Yellow Raisins (Kismis)', 'df', [], '', U(2)],
    ['Honey Dryfruits Mix', 'sb', ['Badam', 'Kaaju', 'Pista', 'Yellow Kismiss', 'Black Kismis', 'Pumpkin Seeds', 'Watermelon Seeds', 'Sunflower Seeds', 'Khajur', 'Honey'], 'Premium Quality', P + 'mixnuts.jpg'],
    ['Anjeer', 'pd', [], 'Premium Quality', U(8)], ['Khajur', 'pd', [], 'Premium Quality', U(4)],
    ['Tea Masala', 'sb', ['Green Elaichi', 'Laung', 'Dalchini', 'Big Elaichi', 'Kalimirch', 'Saunf', 'Jaifal', 'Adrak'], '', U(1)],
  ];
  const t = now();
  const products = L.map(([name, cat, ingredients, quality, img], i) => ({
    id: i + 1, name, cat, sku: 'SN-' + String(i + 1).padStart(3, '0'), quality, description: '', ingredients, images: [img, '', '', ''],
    variants: [['250 g', 249], ['500 g', 499], ['1 kg', 1000]].map(([label, price]) => ({ label, price, mrp: 0, gst: 0, stock: 100 })), active: true, createdAt: t, updatedAt: t,
  }));
  const salt = randHex(16), pw = env.ADMIN_PASSWORD || 'admin123';
  return {
    seq: { product: products.length, testimonial: 3 }, secret: randHex(32),
    admin: { user: env.ADMIN_USER || 'admin', salt, hash: await hashPw(pw, salt), defaultPassword: !env.ADMIN_PASSWORD },
    settings: { storeName: 'Satvik Nuts', phone: '+91 83412 20820', whatsapp: '918341220820', email: '', address: '', shippingFee: 0, freeShippingAbove: 0, pricesIncludeGst: true, lowStock: 10, codEnabled: true, codFee: 0 },
    products, subscribers: [],
    testimonials: [
      { id: 1, name: 'Happy customer', text: 'Fresh, crunchy and well packed. Will order again!', stars: 5 },
      { id: 2, name: 'Regular buyer', text: 'The energy powder is now part of my daily breakfast.', stars: 5 },
      { id: 3, name: 'Verified order', text: 'Quick delivery and very good quality nuts.', stars: 5 },
    ],
  };
}

/* ---------- database ---------- */
let ready = false;
async function init(env) {
  if (ready) return;
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, mob TEXT, date TEXT, data TEXT NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, date TEXT, data TEXT NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, type TEXT, data BLOB NOT NULL, date TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS customers (mob TEXT PRIMARY KEY, name TEXT, email TEXT, salt TEXT, hash TEXT, date TEXT, last TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY AUTOINCREMENT, pid INTEGER NOT NULL, name TEXT, mob TEXT, stars INTEGER, text TEXT, date TEXT, status TEXT)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS carts (mob TEXT PRIMARY KEY, date TEXT, data TEXT NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS visits (day TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 0, v INTEGER NOT NULL DEFAULT 0)'),
  ]);
  ready = true;
}
async function loadStore(env) {
  const row = await env.DB.prepare("SELECT v FROM kv WHERE k='store'").first();
  if (row) return JSON.parse(row.v);
  const s = await seed(env);
  await env.DB.prepare("INSERT OR IGNORE INTO kv (k, v) VALUES ('store', ?)").bind(JSON.stringify(s)).run();
  return JSON.parse((await env.DB.prepare("SELECT v FROM kv WHERE k='store'").first()).v);
}
const saveStore = (env, s) => env.DB.prepare("UPDATE kv SET v=? WHERE k='store'").bind(JSON.stringify(s)).run();
const getOrder = async (env, id) => { const r = await env.DB.prepare('SELECT data FROM orders WHERE id=?').bind(id).first(); return r && JSON.parse(r.data); };
const putOrder = (env, o) => env.DB.prepare('INSERT OR REPLACE INTO orders (id, mob, date, data) VALUES (?,?,?,?)').bind(o.id, o.customer.mob, o.date, JSON.stringify(o));
const allOrders = async env => (await env.DB.prepare('SELECT data FROM orders ORDER BY date DESC').all()).results.map(r => JSON.parse(r.data));

/* ---------- auth ---------- */
const COOKIE = 'sn_admin';
const cookies = req => Object.fromEntries((req.headers.get('Cookie') || '').split(';').map(c => c.trim().split('=')).filter(a => a[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
async function signTok(s, o) { const b = b64u(JSON.stringify(o)); return b + '.' + await hmac(s.secret, b); }
async function isAdmin(req, s) {
  const t = cookies(req)[COOKIE]; if (!t) return false;
  const [b, sig] = t.split('.'); if (!b || !sig) return false;
  if (!safeEq(sig, await hmac(s.secret, b))) return false;
  try { return JSON.parse(unb64u(b)).exp > Date.now(); } catch { return false; }
}
const tries = new Map();
const CCOOKIE = 'sn_cust';
async function custOf(req, s) {
  const t = cookies(req)[CCOOKIE]; if (!t) return null;
  const [b, sig] = t.split('.'); if (!b || !sig || !safeEq(sig, await hmac(s.secret, b))) return null;
  try { const o = JSON.parse(unb64u(b)); return o.c && o.exp > Date.now() ? o.c : null; } catch { return null; }
}
const custCookie = async (s, mob) => `${CCOOKIE}=${await signTok(s, { c: mob, exp: Date.now() + 30 * 864e5 })}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000`;
const normMob = m => String(m || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '').slice(0, 10);
const istDay = (d = new Date()) => new Date(d.getTime() + 330 * 60e3).toISOString().slice(0, 10);

/* ---------- helpers ---------- */
const pubProduct = p => ({ id: p.id, name: p.name, cat: p.cat, sku: p.sku, quality: p.quality, description: p.description, ingredients: p.ingredients, best: !!p.best, images: p.images.filter(Boolean), variants: p.variants.map(v => ({ label: v.label, price: v.price, mrp: v.mrp || 0, gst: v.gst, stock: v.stock })) });

const pctOf = st => Math.min(90, Math.max(0, st.onlineDiscountPct ?? 10));
function findCoupon(s, code, subtotal, mob) {
  code = String(code || '').trim().toUpperCase(); if (!code) return null;
  const c = (s.coupons || []).find(x => x.code === code);
  if (!c || !c.active) throw new HttpError('This coupon code is not valid');
  if (c.expires && new Date(c.expires + 'T23:59:59+05:30') < new Date()) throw new HttpError('This coupon has expired');
  if (c.maxUses && (c.used || 0) >= c.maxUses) throw new HttpError('This coupon has reached its usage limit');
  if (c.minOrder && subtotal < c.minOrder) throw new HttpError(`Add items worth ₹${c.minOrder - subtotal} more to use ${code} (min order ₹${c.minOrder})`);
  if (c.onePerCustomer && mob && (c.usedBy || []).includes(mob)) throw new HttpError('You have already used this coupon');
  let amt = c.type === 'pct' ? Math.round(subtotal * c.value / 100) : c.value;
  if (c.type === 'pct' && c.maxDiscount) amt = Math.min(amt, c.maxDiscount);
  return { code, amount: Math.min(amt, subtotal), label: c.type === 'pct' ? `${c.value}% off` : `₹${c.value} off` };
}
function priceOrder(s, items, method, coupon, mob) {
  const merged = new Map();
  for (const it of Array.isArray(items) ? items : []) {
    const q = parseInt(it.q, 10); if (!(q >= 1 && q <= 99)) throw new HttpError('Invalid quantity');
    const k = it.id + '|' + it.w; merged.set(k, { id: +it.id, w: String(it.w), q: (merged.get(k)?.q || 0) + q });
  }
  if (!merged.size) throw new HttpError('Your cart is empty');
  const incl = s.settings.pricesIncludeGst, lines = [];
  for (const it of merged.values()) {
    const p = s.products.find(x => x.id === it.id && x.active), v = p && p.variants.find(v => v.label === it.w);
    if (!v) throw new HttpError('An item in your cart is no longer available. Please review your cart.');
    if (v.stock < it.q) throw new HttpError(v.stock > 0 ? `Only ${v.stock} left of ${p.name} (${v.label})` : `${p.name} (${v.label}) is out of stock`);
    const amount = r2(v.price * it.q), gst = r2(incl ? amount * v.gst / (100 + v.gst) : amount * v.gst / 100);
    lines.push({ id: p.id, name: p.name, sku: p.sku, w: v.label, q: it.q, price: v.price, gstRate: v.gst, amount, gst, image: p.images[0] || '' });
  }
  const subtotal = r2(lines.reduce((a, l) => a + l.amount, 0)), gst = r2(lines.reduce((a, l) => a + l.gst, 0));
  const st = s.settings, free = st.freeShippingAbove > 0 && subtotal >= st.freeShippingAbove, shipping = free ? 0 : (st.shippingFee || 0);
  const codFee = method === 'COD' && !free ? (st.codFee || 0) : 0, cp = findCoupon(s, coupon, subtotal, mob), couponAmt = cp ? cp.amount : 0;
  const prepaid = method === 'ONLINE' ? Math.round((subtotal - couponAmt) * pctOf(st) / 100) : 0, discount = prepaid + couponAmt;
  return { lines, subtotal, gst, shipping, codFee, discount, prepaid, coupon: cp, total: r2(Math.max(0, subtotal + (incl ? 0 : gst) + shipping + codFee - discount)) };
}
function unCoupon(s, o) { const c = o.coupon && (s.coupons || []).find(x => x.code === o.coupon); if (c) { c.used = Math.max(0, (c.used || 0) - 1); const i = (c.usedBy || []).lastIndexOf(o.customer.mob); if (i >= 0) c.usedBy.splice(i, 1); } }
function restock(s, o) { o.items.forEach(l => { const v = s.products.find(p => p.id === l.id)?.variants.find(v => v.label === l.w); if (v) v.stock += l.q; }); }

function cleanProduct(s, b, id) {
  const name = str(b.name, 120); if (!name) throw new HttpError('Product name is required');
  if (!CATS[b.cat]) throw new HttpError('Choose a category');
  const images = [0, 1, 2, 3].map(i => { const u = str((b.images || [])[i], 200); if (u && !IMG_RE.test(u)) throw new HttpError('Invalid image'); return u; });
  const seen = new Set(), variants = (Array.isArray(b.variants) ? b.variants : []).map(v => {
    const label = str(v.label, 30), price = Number(v.price), gst = Number(v.gst), stock = Number(v.stock), mrp = v.mrp === '' || v.mrp == null ? 0 : Number(v.mrp);
    if (!label) throw new HttpError('Every price row needs a pack size (e.g. 250 g)');
    if (seen.has(label.toLowerCase())) throw new HttpError(`Pack size "${label}" is listed twice`); seen.add(label.toLowerCase());
    if (!(price >= 0) || !isFinite(price)) throw new HttpError(`Enter a valid price for ${label}`);
    if (!(gst >= 0 && gst <= 28)) throw new HttpError(`GST % for ${label} must be between 0 and 28`);
    if (!Number.isInteger(stock) || stock < 0) throw new HttpError(`Stock for ${label} must be a whole number`);
    if (!(mrp >= 0) || !isFinite(mrp)) throw new HttpError(`Enter a valid MRP for ${label}`);
    if (mrp && mrp < price) throw new HttpError(`MRP for ${label} must be higher than the selling price (or leave it empty)`);
    return { label, price: r2(price), mrp: r2(mrp), gst, stock };
  });
  const active = b.active !== false;
  if (active && !images[0]) throw new HttpError('Add at least the main image (image 1) before publishing');
  const sku = str(b.sku, 30) || ('SN-' + String(id).padStart(3, '0'));
  if (s.products.some(p => p.sku.toLowerCase() === sku.toLowerCase() && p.id !== id)) throw new HttpError(`SKU ${sku} is already used`);
  return { name, cat: b.cat, sku, quality: str(b.quality, 60), description: str(b.description, 5000), ingredients: (Array.isArray(b.ingredients) ? b.ingredients : []).map(x => str(x, 60)).filter(Boolean).slice(0, 40), images, variants, active, best: !!b.best };
}
const dropImage = (env, url) => { const m = /^\/uploads\/([\w-]+)$/.exec(url || ''); return m ? env.DB.prepare('DELETE FROM images WHERE id=?').bind(m[1]).run() : null; };
const adminSettings = (s, env, origin) => { const c = rzp(env, s); return { ...s.settings, srPassword: undefined, srPasswordSet: !!s.settings.srPassword, rzpKeySecret: undefined, rzpWebhookSecret: undefined, onlineEnabled: s.settings.onlineEnabled !== false, rzpKeyId: c.id, rzpSecretSet: !!c.sec, rzpWebhookSet: !!c.wh, rzpFromEnv: !!env.RAZORPAY_KEY_ID, rzpLive: /^rzp_live_/.test(c.id), rzpReady: c.on }; };

/* ---------- Razorpay ---------- */
const RZ = env => (env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1');
const rzp = (env, s) => { const st = s.settings, id = env.RAZORPAY_KEY_ID || st.rzpKeyId || '', sec = env.RAZORPAY_KEY_SECRET || st.rzpKeySecret || '', wh = env.RAZORPAY_WEBHOOK_SECRET || st.rzpWebhookSecret || ''; return { id, sec, wh, on: !!(id && sec) && st.onlineEnabled !== false }; };
async function hmacHex(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function rzpCreate(env, c, paise, receipt) {
  const r = await fetch(RZ(env) + '/orders', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + btoa(c.id + ':' + c.sec) }, body: JSON.stringify({ amount: paise, currency: 'INR', receipt, notes: { order: receipt } }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error((j.error && j.error.description) || 'Gateway error ' + r.status);
  return j;
}
function markPaid(o, paymentId) {
  if (['paid', 'refund_due', 'refunded'].includes(o.payStatus)) return false;
  o.paymentId = String(paymentId || ''); o.paidAt = now();
  if (o.cancelled) o.payStatus = 'refund_due'; else { o.payStatus = 'paid'; if (o.status === 0) o.status = 1; }
  return true;
}
async function afterPaid(env, s, o) {   // auto-send paid online orders to Shiprocket
  if (o.payStatus === 'paid' && s.settings.srAuto && s.settings.srPickup && !(o.sr && o.sr.orderId)) { try { await srPush(env, s, o); delete o.srError; } catch (e) { o.srError = e.message; } }
}
async function sweepUnpaid(env, s) {   // release stock held by online orders not paid within 30 minutes
  const cut = new Date(Date.now() - 30 * 60e3).toISOString();
  const rows = (await env.DB.prepare('SELECT data FROM orders WHERE date < ?').bind(cut).all()).results.map(x => JSON.parse(x.data)).filter(o => o.pay === 'ONLINE' && o.payStatus === 'pending' && !o.cancelled);
  if (!rows.length) return;
  rows.forEach(o => { restock(s, o); unCoupon(s, o); o.cancelled = true; o.payStatus = 'unpaid'; o.cancelReason = 'Payment not completed'; });
  await env.DB.batch([...rows.map(o => putOrder(env, o)), env.DB.prepare("UPDATE kv SET v=? WHERE k='store'").bind(JSON.stringify(s))]);
}

/* ---------- Shiprocket ---------- */
const SR = env => (env.SHIPROCKET_BASE || 'https://apiv2.shiprocket.in/v1/external');
const srCreds = (env, s) => ({ email: env.SHIPROCKET_EMAIL || s.settings.srEmail || '', password: env.SHIPROCKET_PASSWORD || s.settings.srPassword || '' });
async function srToken(env, s, force) {
  const c = srCreds(env, s);
  if (!c.email || !c.password) throw new HttpError('Shiprocket is not connected. Add your Shiprocket API user email and password in Settings.');
  const row = await env.DB.prepare("SELECT v FROM kv WHERE k='sr_token'").first();
  if (!force && row) { const t = JSON.parse(row.v); if (t.email === c.email && t.exp > Date.now()) return t.token; }
  const r = await fetch(SR(env) + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(c) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.token) throw new HttpError('Shiprocket login failed: ' + (j.message || r.status) + '. Check the API user email/password in Settings.');
  await env.DB.prepare("INSERT OR REPLACE INTO kv (k, v) VALUES ('sr_token', ?)").bind(JSON.stringify({ token: j.token, email: c.email, exp: Date.now() + 8 * 864e5 })).run();
  return j.token;
}
async function srCall(env, s, method, path, body) {
  for (let i = 0; i < 2; i++) {
    const tok = await srToken(env, s, i > 0);
    const r = await fetch(SR(env) + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401 && i === 0) continue;
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = j.errors ? Object.values(j.errors).flat().join(' ') : ''; throw new HttpError('Shiprocket: ' + (j.message || r.status) + (e ? ' – ' + e : '')); }
    return j;
  }
}
const packKg = label => { const m = /([\d.]+)\s*(kg|g)/i.exec(label || ''); return m ? (m[2].toLowerCase() === 'kg' ? +m[1] : +m[1] / 1000) : 0.25; };
async function srPush(env, s, o) {
  if (o.sr && o.sr.orderId) throw new HttpError('This order is already in Shiprocket (#' + o.sr.orderId + ').');
  const st = s.settings, c = o.customer;
  if (!st.srPickup) throw new HttpError('Add your Shiprocket pickup location name in Settings first.');
  if (o.pay === 'ONLINE' && o.payStatus !== 'paid') throw new HttpError('This online order has not been paid yet.');
  const kg = Math.max(0.5, Math.round((o.items.reduce((a, l) => a + packKg(l.w) * l.q, 0) * 1.1) * 100) / 100);
  const [first, ...rest] = c.name.split(' ');
  const d = new Date(o.date), p2 = n => String(n).padStart(2, '0');
  const ist = new Date(d.getTime() + 5.5 * 3600e3);
  const body = {
    order_id: o.id, order_date: `${ist.getUTCFullYear()}-${p2(ist.getUTCMonth() + 1)}-${p2(ist.getUTCDate())} ${p2(ist.getUTCHours())}:${p2(ist.getUTCMinutes())}`,
    pickup_location: st.srPickup, channel_id: '', comment: o.payNote || '',
    billing_customer_name: first, billing_last_name: rest.join(' '), billing_address: c.house + ', ' + c.street, billing_address_2: c.land ? 'Near ' + c.land : '',
    billing_city: c.city, billing_pincode: c.pin, billing_state: c.state, billing_country: 'India', billing_email: c.email || st.email || 'orders@satviknuts.com', billing_phone: c.mob,
    shipping_is_billing: true,
    order_items: o.items.map(l => ({ name: l.name + ' (' + l.w + ')', sku: l.sku + '-' + l.w.replace(/\s+/g, ''), units: l.q, selling_price: l.price, discount: 0, tax: l.gstRate || 0, hsn: '' })),
    payment_method: o.payStatus === 'paid' ? 'Prepaid' : 'COD',
    shipping_charges: o.shipping || 0, giftwrap_charges: 0, transaction_charges: o.codFee || 0, total_discount: o.discount || 0, sub_total: o.subtotal,
    length: +st.srL || 20, breadth: +st.srB || 15, height: +st.srH || 10, weight: kg,
  };
  const j = await srCall(env, s, 'POST', '/orders/create/adhoc', body);
  o.sr = { orderId: j.order_id, shipmentId: j.shipment_id, status: j.status || 'NEW', awb: j.awb_code || '', courier: j.courier_name || '', at: now() };
  if (o.status < 1 && !o.cancelled) o.status = 1;
  return o;
}
async function srSync(env, s, o) {
  if (!o.sr || !o.sr.orderId) throw new HttpError('Send this order to Shiprocket first.');
  try {
    const j = await srCall(env, s, 'GET', '/orders/show/' + o.sr.orderId);
    const d = j.data || {}, sh = (d.shipments && (Array.isArray(d.shipments) ? d.shipments[0] : d.shipments)) || {};
    o.sr.status = d.status || o.sr.status; o.sr.awb = sh.awb || d.awb_code || o.sr.awb; o.sr.courier = sh.courier || d.courier_name || o.sr.courier;
  } catch (e) { if (!o.sr.shipmentId) throw e; }
  if (o.sr.shipmentId) {
    try {
      const t = await srCall(env, s, 'GET', '/courier/track/shipment/' + o.sr.shipmentId);
      const td = (t && t.tracking_data) || (t && t[o.sr.shipmentId] && t[o.sr.shipmentId].tracking_data) || {};
      const tr = (td.shipment_track || [])[0] || {};
      if (tr.awb_code) o.sr.awb = tr.awb_code; if (tr.courier_name) o.sr.courier = tr.courier_name;
      if (tr.current_status) o.sr.status = tr.current_status;
      if (td.track_url) o.sr.trackUrl = td.track_url;
    } catch (_) {}
  }
  const S = String(o.sr.status || '').toUpperCase();
  if (!o.cancelled) {
    if (/DELIVERED/.test(S) && !/UNDELIVERED|RTO/.test(S)) { o.status = 6; o.payStatus = 'paid'; }
    else if (/OUT FOR DELIVERY/.test(S)) o.status = Math.max(o.status, 5);
    else if (/SHIPPED|IN TRANSIT|PICKED UP|REACHED/.test(S)) o.status = Math.max(o.status, 4);
    else if (/PICKUP|MANIFEST|AWB|READY/.test(S)) o.status = Math.max(o.status, 3);
  }
  o.sr.syncedAt = now();
  return o;
}

/* ---------- router ---------- */
export async function onRequest({ request, env, params }) {
  if (!env.DB) return fail('Database not connected. In Cloudflare: Pages project → Settings → Bindings → add D1 database with variable name DB, then redeploy.', 500);
  try {
    await init(env);
    const url = new URL(request.url), M = request.method, path = '/' + [].concat(params.path || []).join('/');
    const body = async () => { try { return await request.json(); } catch { return {}; } };
    const s = await loadStore(env);

    /* ----- public ----- */
    if (M === 'GET' && path === '/store') {
      const st = s.settings;
      return json({ settings: { storeName: st.storeName, phone: st.phone, whatsapp: st.whatsapp || '918341220820', email: st.email || 'satviknuts0906@gmail.com', address: st.address, shippingFee: st.shippingFee, freeShippingAbove: st.freeShippingAbove, pricesIncludeGst: st.pricesIncludeGst, codEnabled: st.codEnabled !== false, codFee: st.codFee || 0, onlineDiscountPct: pctOf(st), onlineEnabled: rzp(env, s).on, instagram: st.instagram ?? 'https://www.instagram.com/satviknuts/', facebook: st.facebook || '', youtube: st.youtube || '', showPhone: st.showPhone !== false, announce: st.announce ?? 'Get {pct}% OFF on all prepaid orders', hasCoupons: (s.coupons || []).some(c => c.active) }, categories: CATS, products: s.products.filter(p => p.active).map(pubProduct), testimonials: s.testimonials });
    }
    if (M === 'POST' && path === '/orders') {
      const b = await body(), c = b.customer || {};
      const cu = { name: str(c.name, 80), mob: String(c.mob || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '').slice(0, 10), email: str(c.email, 120), house: str(c.house, 120), street: str(c.street, 200), city: str(c.city, 80), state: str(c.state, 80), pin: str(c.pin, 6), land: str(c.land, 120) };
      let bad = cu.name.length < 2 || !/^[6-9]\d{9}$/.test(cu.mob) || (cu.email && !/^\S+@\S+\.\S+$/.test(cu.email)) || !/^\d{6}$/.test(cu.pin) || ['house', 'street', 'city', 'state'].some(k => !cu[k]);
      if (bad) return fail('Please check your delivery details');
      const method = b.pay === 'ONLINE' ? 'ONLINE' : 'COD', rz = rzp(env, s);
      if (method === 'COD' && s.settings.codEnabled === false) return fail('Cash on Delivery is not available right now. Please choose online payment.');
      if (method === 'ONLINE' && !rz.on) return fail('Online payment is not available right now. Please choose Cash on Delivery.');
      await sweepUnpaid(env, s);
      const po = priceOrder(s, b.items, method, b.coupon, cu.mob);
      if (po.coupon) { const c = s.coupons.find(x => x.code === po.coupon.code); c.used = (c.used || 0) + 1; c.usedBy = [...(c.usedBy || []), cu.mob].slice(-2000); }
      po.lines.forEach(l => { s.products.find(p => p.id === l.id).variants.find(v => v.label === l.w).stock -= l.q; });
      const id = 'SN' + Date.now().toString(36).toUpperCase() + randHex(1).toUpperCase();
      const o = { id, customer: cu, items: po.lines, subtotal: po.subtotal, gst: po.gst, shipping: po.shipping, codFee: po.codFee, discount: po.discount, prepaidDiscount: po.prepaid, coupon: po.coupon ? po.coupon.code : '', couponDiscount: po.coupon ? po.coupon.amount : 0, total: po.total, gstIncluded: s.settings.pricesIncludeGst, payNote: str(b.payNote, 60), pay: method, payStatus: method === 'COD' ? 'due' : 'pending', status: 0, cancelled: false, date: now() };
      await env.DB.batch([putOrder(env, o), env.DB.prepare("UPDATE kv SET v=? WHERE k='store'").bind(JSON.stringify(s)), env.DB.prepare('DELETE FROM carts WHERE mob=?').bind(cu.mob)]);
      if (method === 'ONLINE') {
        try {
          const g = await rzpCreate(env, rz, Math.round(o.total * 100), id);
          o.rzpOrderId = g.id; await putOrder(env, o).run();
          return json({ id, total: o.total, pay: 'ONLINE', razorpay: { key: rz.id, orderId: g.id, amount: g.amount, name: s.settings.storeName } });
        } catch (e) {
          restock(s, o); unCoupon(s, o); o.cancelled = true; o.payStatus = 'unpaid'; o.cancelReason = 'Could not reach payment gateway';
          await env.DB.batch([putOrder(env, o), env.DB.prepare("UPDATE kv SET v=? WHERE k='store'").bind(JSON.stringify(s))]);
          console.error('Razorpay order failed', e.message);
          return fail('Could not start the payment. Please try again, or choose Cash on Delivery.', 502);
        }
      }
      if (s.settings.srAuto && s.settings.srPickup) { try { await srPush(env, s, o); await putOrder(env, o).run(); } catch (e) { o.srError = e.message; await putOrder(env, o).run(); } }
      return json({ id, total: o.total, pay: 'COD' });
    }
    if (M === 'GET' && /^\/reviews\/\d+$/.test(path)) {
      const rs = (await env.DB.prepare("SELECT name, stars, text, date FROM reviews WHERE pid=? AND status='ok' ORDER BY id DESC LIMIT 100").bind(+path.split('/')[2]).all()).results;
      return json({ reviews: rs, count: rs.length, avg: rs.length ? Math.round(rs.reduce((a, r) => a + r.stars, 0) / rs.length * 10) / 10 : 0 });
    }
    if (M === 'GET' && path === '/ratings') {
      const rs = (await env.DB.prepare("SELECT pid, COUNT(*) AS n, AVG(stars) AS a FROM reviews WHERE status='ok' GROUP BY pid").all()).results;
      return json(Object.fromEntries(rs.map(r => [r.pid, { n: r.n, a: Math.round(r.a * 10) / 10 }])));
    }
    if (M === 'POST' && path === '/reviews') {
      const ip = request.headers.get('CF-Connecting-IP') || 'x', key = 'r' + ip, t = tries.get(key) || { n: 0, at: Date.now() };
      if (Date.now() - t.at > 60 * 60e3) { t.n = 0; t.at = Date.now(); }
      if (t.n >= 5) return fail('You have sent several reviews. Please try again later.', 429);
      const b = await body(), pid = +b.pid, name = str(b.name, 60), text = str(b.text, 1000), stars = Math.round(+b.stars), mob = normMob(b.mob);
      if (!s.products.some(p => p.id === pid)) return fail('Product not found', 404);
      if (name.length < 2) return fail('Please enter your name');
      if (!(stars >= 1 && stars <= 5)) return fail('Please choose a star rating');
      if (text.length < 3) return fail('Please write a few words about the product');
      t.n++; tries.set(key, t);
      await env.DB.prepare("INSERT INTO reviews (pid, name, mob, stars, text, date, status) VALUES (?,?,?,?,?,?, 'pending')").bind(pid, name, /^[6-9]\d{9}$/.test(mob) ? mob : '', stars, text, now()).run();
      return json({ ok: true });
    }
    if (M === 'POST' && path === '/coupon') {
      const b = await body();
      try { const po = priceOrder(s, b.items, b.pay === 'ONLINE' ? 'ONLINE' : 'COD', b.code, normMob(b.mob)); return json({ ok: true, code: po.coupon.code, label: po.coupon.label, amount: po.coupon.amount }); }
      catch (e) { if (e instanceof HttpError) return fail(e.message); throw e; }
    }
    if (M === 'POST' && path === '/checkout/draft') {
      const b = await body(), mob = normMob(b.mob);
      if (!/^[6-9]\d{9}$/.test(mob)) return json({ ok: false });
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, 30).map(it => ({ id: +it.id, w: str(it.w, 20), q: Math.min(99, Math.max(1, parseInt(it.q, 10) || 1)) }));
      if (!items.length) return json({ ok: false });
      const lines = items.map(it => { const p = s.products.find(x => x.id === it.id), v = p && p.variants.find(v => v.label === it.w); return p && v ? { name: p.name, w: v.label, q: it.q, amount: v.price * it.q } : null; }).filter(Boolean);
      const d = { mob, name: str(b.name, 80), email: str(b.email, 120), city: str(b.city, 80), pin: str(b.pin, 6), items: lines, value: lines.reduce((a, l) => a + l.amount, 0), date: now() };
      await env.DB.prepare('INSERT INTO carts (mob, date, data) VALUES (?,?,?) ON CONFLICT(mob) DO UPDATE SET date=excluded.date, data=excluded.data').bind(mob, d.date, JSON.stringify(d)).run();
      return json({ ok: true });
    }
    if (M === 'GET' && path.startsWith('/pincode/')) {
      const pin = path.split('/')[2] || '';
      if (!/^[1-9]\d{5}$/.test(pin)) return fail('Enter a valid 6-digit pincode');
      try {
        const r = await fetch('https://api.postalpincode.in/pincode/' + pin, { cf: { cacheTtl: 2592000, cacheEverything: true } });
        const j = await r.json(), d = Array.isArray(j) && j[0];
        if (!d || d.Status !== 'Success' || !d.PostOffice || !d.PostOffice.length) return fail('Pincode not found – please check', 404);
        const po = d.PostOffice[0];
        return json({ pin, city: po.District, state: po.State, area: po.Name }, 200, { 'Cache-Control': 'public, max-age=86400' });
      } catch (e) { return fail('Could not look up pincode – please enter city and state', 502); }
    }
    if (M === 'POST' && path === '/payments/verify') {
      const b = await body(), c = rzp(env, s), o = await getOrder(env, str(b.id, 40));
      if (!o || o.pay !== 'ONLINE' || !c.sec || !o.rzpOrderId || o.rzpOrderId !== b.razorpay_order_id) return fail('Order not found', 404);
      if (!safeEq(await hmacHex(c.sec, o.rzpOrderId + '|' + String(b.razorpay_payment_id || '')), String(b.razorpay_signature || ''))) return fail('Payment could not be verified', 400);
      if (markPaid(o, b.razorpay_payment_id)) await afterPaid(env, s, o);
      await putOrder(env, o).run(); return json({ ok: true, id: o.id });
    }
    if (M === 'POST' && path === '/payments/callback') {
      /* Razorpay redirect mode (used on iPhone/iPad): Razorpay POSTs a form here, then we send the customer back to the shop */
      const id = str(url.searchParams.get('id'), 40), o = await getOrder(env, id), c = rzp(env, s);
      let f = {}; try { f = Object.fromEntries(await request.formData()); } catch {}
      const go = h => new Response(null, { status: 303, headers: { Location: '/' + h } });
      if (!o || o.pay !== 'ONLINE' || !c.sec) return go('#/');
      const pid = String(f.razorpay_payment_id || ''), sig = String(f.razorpay_signature || ''), roid = String(f.razorpay_order_id || '');
      if (pid && sig && roid === o.rzpOrderId && safeEq(await hmacHex(c.sec, o.rzpOrderId + '|' + pid), sig)) {
        if (markPaid(o, pid)) await afterPaid(env, s, o);
        await putOrder(env, o).run(); return go('#/paid/' + encodeURIComponent(o.id));
      }
      if (o.payStatus === 'pending' && !o.cancelled) {
        restock(s, o); unCoupon(s, o); o.cancelled = true; o.payStatus = 'unpaid'; o.cancelReason = 'Payment not completed';
        await env.DB.batch([putOrder(env, o), env.DB.prepare("UPDATE kv SET v=? WHERE k='store'").bind(JSON.stringify(s))]);
      }
      return go('#/payfail');
    }
    if (M === 'POST' && path === '/payments/abandon') {
      const b = await body(), o = await getOrder(env, str(b.id, 40));
      if (o && o.pay === 'ONLINE' && o.payStatus === 'pending' && !o.cancelled && o.rzpOrderId === b.razorpay_order_id) {
        restock(s, o); unCoupon(s, o); o.cancelled = true; o.payStatus = 'unpaid'; o.cancelReason = 'Payment not completed';
        await env.DB.batch([putOrder(env, o), env.DB.prepare("UPDATE kv SET v=? WHERE k='store'").bind(JSON.stringify(s))]);
      }
      return json({ ok: true });
    }
    if (M === 'POST' && path === '/payments/webhook') {
      const c = rzp(env, s), sig = request.headers.get('x-razorpay-signature') || '', raw = await request.text();
      if (!c.wh || !sig) return fail('Webhook not configured', 400);
      if (!safeEq(await hmacHex(c.wh, raw), sig)) return fail('Bad signature', 400);
      let ev = {}; try { ev = JSON.parse(raw); } catch {}
      const pay = ev.payload && ev.payload.payment && ev.payload.payment.entity;
      if ((ev.event === 'payment.captured' || ev.event === 'order.paid') && pay && pay.order_id) {
        const row = (await env.DB.prepare('SELECT data FROM orders ORDER BY date DESC LIMIT 500').all()).results.map(x => JSON.parse(x.data)).find(o => o.rzpOrderId === pay.order_id);
        if (row && pay.status === 'captured' && pay.amount === Math.round(row.total * 100) && markPaid(row, pay.id)) { await afterPaid(env, s, row); await putOrder(env, row).run(); }
      }
      return json({ ok: true });
    }
    if (M === 'GET' && path === '/orders/track') {
      const o = await getOrder(env, str(url.searchParams.get('id'), 40).toUpperCase());
      if (!o || o.customer.mob !== String(url.searchParams.get('mob') || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '')) return fail('No order found for that ID and mobile number.', 404);
      return json({ id: o.id, total: o.total, pay: o.pay, payStatus: o.payStatus, status: o.status, cancelled: o.cancelled, steps: STEPS, date: o.date, awb: o.sr && o.sr.awb || '', courier: o.sr && o.sr.courier || '', trackUrl: o.sr && o.sr.awb ? (o.sr.trackUrl || 'https://shiprocket.co/tracking/' + o.sr.awb) : '' });
    }
    if (M === 'POST' && path === '/messages') {
      const b = await body(), m = { id: crypto.randomUUID(), name: str(b.name, 80), phone: str(b.phone, 20), email: str(b.email, 120), message: str(b.message, 2000), date: now() };
      if (!m.name || !m.message) return fail('Name and message are required');
      await env.DB.prepare('INSERT INTO messages (id, date, data) VALUES (?,?,?)').bind(m.id, m.date, JSON.stringify(m)).run();
      return json({ ok: true });
    }
    /* ----- visits (simple counter: n = page views, v = unique visitors per day) ----- */
    if (M === 'POST' && path === '/visit') {
      const nu = (await body()).first ? 1 : 0;
      await env.DB.prepare('INSERT INTO visits (day, n, v) VALUES (?, 1, ?) ON CONFLICT(day) DO UPDATE SET n = n + 1, v = v + ?').bind(istDay(), nu, nu).run();
      return json({ ok: true });
    }

    /* ----- customer accounts ----- */
    if (M === 'POST' && (path === '/account/register' || path === '/account/login')) {
      const ip = request.headers.get('CF-Connecting-IP') || 'x', key = 'c' + ip, t = tries.get(key) || { n: 0, at: Date.now() };
      if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now(); }
      if (t.n >= 15) return fail('Too many attempts. Try again in 15 minutes.', 429);
      const b = await body(), mob = normMob(b.mob), pw = typeof b.password === 'string' ? b.password : '';
      if (!/^[6-9]\d{9}$/.test(mob)) return fail('Enter a valid 10-digit mobile number');
      const row = await env.DB.prepare('SELECT * FROM customers WHERE mob=?').bind(mob).first();
      if (path === '/account/register') {
        const name = str(b.name, 80), email = str(b.email, 120).toLowerCase();
        if (name.length < 2) return fail('Please enter your name');
        if (email && !/^\S+@\S+\.\S+$/.test(email)) return fail('Enter a valid email');
        if (pw.length < 6) return fail('Password must be at least 6 characters');
        if (row) return fail('This mobile number already has an account. Please log in.', 409);
        const salt = randHex(16);
        await env.DB.prepare('INSERT INTO customers (mob, name, email, salt, hash, date, last) VALUES (?,?,?,?,?,?,?)').bind(mob, name, email, salt, await hashPw(pw, salt), now(), now()).run();
      } else {
        if (!row || !pw || !safeEq(await hashPw(pw, row.salt), row.hash)) { t.n++; tries.set(key, t); return fail('Wrong mobile number or password', 401); }
        await env.DB.prepare('UPDATE customers SET last=? WHERE mob=?').bind(now(), mob).run();
      }
      tries.delete(key);
      return json({ ok: true }, 200, { 'Set-Cookie': await custCookie(s, mob) });
    }
    if (M === 'POST' && path === '/account/logout') return json({ ok: true }, 200, { 'Set-Cookie': `${CCOOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` });
    if (path === '/account/me') {
      const mob = await custOf(request, s); if (!mob) return fail('Please log in', 401);
      const row = await env.DB.prepare('SELECT mob, name, email, date FROM customers WHERE mob=?').bind(mob).first();
      if (!row) return fail('Please log in', 401);
      if (M === 'PUT') {
        const b = await body(), name = str(b.name, 80), email = str(b.email, 120).toLowerCase();
        if (name.length < 2) return fail('Please enter your name');
        if (email && !/^\S+@\S+\.\S+$/.test(email)) return fail('Enter a valid email');
        let set = 'name=?, email=?', args = [name, email];
        if (b.newPassword) {
          const full = await env.DB.prepare('SELECT salt, hash FROM customers WHERE mob=?').bind(mob).first();
          if (!safeEq(await hashPw(String(b.password || ''), full.salt), full.hash)) return fail('Current password is wrong');
          if (String(b.newPassword).length < 6) return fail('New password must be at least 6 characters');
          const salt = randHex(16); set += ', salt=?, hash=?'; args.push(salt, await hashPw(String(b.newPassword), salt));
        }
        await env.DB.prepare(`UPDATE customers SET ${set} WHERE mob=?`).bind(...args, mob).run();
        return json({ ok: true });
      }
      const orders = (await env.DB.prepare('SELECT data FROM orders WHERE mob=? ORDER BY date DESC LIMIT 50').bind(mob).all()).results.map(r => JSON.parse(r.data))
        .map(o => ({ id: o.id, date: o.date, total: o.total, status: o.status, cancelled: o.cancelled, pay: o.pay, payStatus: o.payStatus, items: o.items.map(l => ({ name: l.name, w: l.w, q: l.q })), customer: o.customer }));
      return json({ ...row, orders });
    }

    if (M === 'POST' && path === '/subscribe') {
      const e = str((await body()).email, 120).toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(e)) return fail('Enter a valid email');
      if (!s.subscribers.some(x => x.email === e)) { s.subscribers.push({ email: e, date: now() }); await saveStore(env, s); }
      return json({ ok: true });
    }

    /* ----- admin login ----- */
    if (M === 'POST' && path === '/admin/login') {
      const ip = request.headers.get('CF-Connecting-IP') || 'x', t = tries.get(ip) || { n: 0, at: Date.now() };
      if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now(); }
      if (t.n >= 10) return fail('Too many attempts. Try again in 15 minutes.', 429);
      const { user, password } = await body();
      const ok = user === s.admin.user && typeof password === 'string' && safeEq(await hashPw(password, s.admin.salt), s.admin.hash);
      if (!ok) { t.n++; tries.set(ip, t); return fail('Wrong username or password', 401); }
      tries.delete(ip);
      const tok = await signTok(s, { exp: Date.now() + 12 * 3600e3 });
      return json({ ok: true, defaultPassword: !!s.admin.defaultPassword }, 200, { 'Set-Cookie': `${COOKIE}=${tok}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=43200` });
    }
    if (M === 'POST' && path === '/admin/logout') return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` });

    if (path.startsWith('/admin/')) {
      if (!await isAdmin(request, s)) return fail('Please log in', 401);
      const seg = path.split('/').slice(2);   // e.g. ['products','5']

      if (M === 'GET' && path === '/admin/me') return json({ ok: true, user: s.admin.user, defaultPassword: !!s.admin.defaultPassword });
      if (M === 'PUT' && path === '/admin/password') {
        const { current, next } = await body();
        if (!safeEq(await hashPw(String(current || ''), s.admin.salt), s.admin.hash)) return fail('Current password is wrong');
        if (typeof next !== 'string' || next.length < 8) return fail('New password must be at least 8 characters');
        s.admin.salt = randHex(16); s.admin.hash = await hashPw(next, s.admin.salt); s.admin.defaultPassword = false; await saveStore(env, s); return json({ ok: true });
      }
      if (M === 'POST' && path === '/admin/upload') {
        const fd = await request.formData(), f = fd.get('image');
        if (!f || typeof f === 'string') return fail('No image received');
        if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) return fail('Only JPG, PNG, WEBP or GIF images are allowed');
        if (f.size > 1900000) return fail('Image is too large – please use a photo under 1.9 MB');
        const id = Date.now().toString(36) + randHex(5);
        await env.DB.prepare('INSERT INTO images (id, type, data, date) VALUES (?,?,?,?)').bind(id, f.type, await f.arrayBuffer(), now()).run();
        return json({ url: '/uploads/' + id });
      }
      if (seg[0] === 'products') {
        if (M === 'GET' && !seg[1]) return json({ products: s.products, categories: CATS });
        if (M === 'PUT' && seg[1] === 'order') {
          const ids = (await body()).ids; if (!Array.isArray(ids)) throw new HttpError('Invalid order');
          const pos = new Map(ids.map((id, i) => [+id, i])); s.products.sort((a, b) => (pos.has(a.id) ? pos.get(a.id) : 1e6 + a.id) - (pos.has(b.id) ? pos.get(b.id) : 1e6 + b.id));
          await saveStore(env, s); return json({ ok: true });
        }
        if (M === 'POST' && !seg[1]) { const id = s.seq.product + 1, c = cleanProduct(s, await body(), id); s.seq.product = id; const p = { id, ...c, createdAt: now(), updatedAt: now() }; s.products.push(p); await saveStore(env, s); return json(p); }
        const p = s.products.find(x => x.id === +seg[1]); if (!p) return fail('Not found', 404);
        if (M === 'PUT') { const c = cleanProduct(s, await body(), p.id); for (const u of p.images) if (u && !c.images.includes(u)) await dropImage(env, u); Object.assign(p, c, { updatedAt: now() }); await saveStore(env, s); return json(p); }
        if (M === 'DELETE') { for (const u of p.images) await dropImage(env, u); s.products = s.products.filter(x => x !== p); await saveStore(env, s); return json({ ok: true }); }
      }
      if (M === 'PATCH' && path === '/admin/inventory') {
        const { id, label, stock } = await body(), v = s.products.find(x => x.id === +id)?.variants.find(v => v.label === label), n = Number(stock);
        if (!v) return fail('Not found', 404); if (!Number.isInteger(n) || n < 0) return fail('Stock must be a whole number');
        v.stock = n; await saveStore(env, s); return json({ ok: true });
      }
      if (seg[0] === 'orders') {
        if (M === 'GET' && !seg[1]) { await sweepUnpaid(env, s); return json({ orders: await allOrders(env), steps: STEPS }); }
        if (M === 'POST' && seg[1] && (seg[2] === 'shiprocket' || seg[2] === 'shiprocket-sync')) {
          const o = await getOrder(env, seg[1]); if (!o) return fail('Not found', 404);
          if (seg[2] === 'shiprocket') { if (o.cancelled) return fail('This order is cancelled.'); await srPush(env, s, o); delete o.srError; } else await srSync(env, s, o);
          await putOrder(env, o).run(); return json(o);
        }
        if (M === 'PATCH' && seg[1]) {
          const o = await getOrder(env, seg[1]); if (!o) return fail('Not found', 404);
          const b = await body(), ps = b.payStatus;
          if (ps) {
            if (ps === 'paid' && !o.cancelled) { o.payStatus = 'paid'; o.paidAt = now(); }
            else if (ps === 'refunded' && o.payStatus === 'refund_due') o.payStatus = 'refunded';
            else return fail('That payment change is not allowed');
            await putOrder(env, o).run(); return json(o);
          }
          if (o.cancelled) return fail('A cancelled order cannot be changed');
          if (b.status === 'cancelled') {
            if (o.status === 6) return fail('A delivered order cannot be cancelled');
            restock(s, o); unCoupon(s, o); o.cancelled = true; o.payStatus = o.payStatus === 'paid' ? 'refund_due' : 'unpaid';
            await env.DB.batch([putOrder(env, o), env.DB.prepare("UPDATE kv SET v=? WHERE k='store'").bind(JSON.stringify(s))]); return json(o);
          }
          const n = Number(b.status); if (!Number.isInteger(n) || n < 0 || n > 6) return fail('Invalid status');
          o.status = n; if (n === 6) o.payStatus = 'paid';
          await putOrder(env, o).run(); return json(o);
        }
      }
      if (M === 'POST' && path === '/admin/shiprocket/test') { await srToken(env, s, true); return json({ ok: true }); }
      if (M === 'GET' && path === '/admin/dashboard') {
        const orders = await allOrders(env), live = orders.filter(o => !o.cancelled), low = [];
        const msgs = (await env.DB.prepare('SELECT COUNT(*) AS n FROM messages').first()).n;
        s.products.forEach(p => p.variants.forEach(v => { if (v.stock <= s.settings.lowStock) low.push({ id: p.id, name: p.name, label: v.label, stock: v.stock }); }));
        return json({ products: s.products.length, active: s.products.filter(p => p.active).length, orders: orders.length, newOrders: live.filter(o => o.status === 0).length, refundDue: orders.filter(o => o.payStatus === 'refund_due').length,
          revenue: r2(live.reduce((a, o) => a + o.total, 0)), gstCollected: r2(live.reduce((a, o) => a + o.gst, 0)), messages: msgs, subscribers: s.subscribers.length,
          customers: (await env.DB.prepare('SELECT COUNT(*) AS n FROM customers').first()).n,
          visits: (await env.DB.prepare('SELECT day, n, v FROM visits ORDER BY day DESC LIMIT 30').all()).results,
          lowStock: low, noPrice: s.products.filter(p => !p.variants.length).map(p => ({ id: p.id, name: p.name })), recent: orders.slice(0, 6) });
      }
      if (seg[0] === 'reviews') {
        if (M === 'GET') { const rs = (await env.DB.prepare('SELECT * FROM reviews ORDER BY id DESC LIMIT 500').all()).results; const nm = Object.fromEntries(s.products.map(p => [p.id, p.name])); return json({ reviews: rs.map(r => ({ ...r, product: nm[r.pid] || 'Deleted product' })) }); }
        if (M === 'PUT' && seg[1]) { const st = (await body()).status === 'ok' ? 'ok' : 'hidden'; await env.DB.prepare('UPDATE reviews SET status=? WHERE id=?').bind(st, +seg[1]).run(); return json({ ok: true }); }
        if (M === 'DELETE' && seg[1]) { await env.DB.prepare('DELETE FROM reviews WHERE id=?').bind(+seg[1]).run(); return json({ ok: true }); }
      }
      if (seg[0] === 'coupons') {
        s.coupons = s.coupons || []; const n = (v, d) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? Math.round(x * 100) / 100 : d; };
        if (M === 'GET') return json({ coupons: s.coupons.map(({ usedBy, ...c }) => c) });
        if (M === 'POST' || M === 'PUT') {
          const b = await body(), code = str(b.code, 30).toUpperCase().replace(/\s+/g, '');
          if (!/^[A-Z0-9_-]{3,30}$/.test(code)) throw new HttpError('Code must be 3–30 letters/numbers (no spaces)');
          const type = b.type === 'flat' ? 'flat' : 'pct', value = n(b.value, 0);
          if (!(value > 0) || (type === 'pct' && value > 90)) throw new HttpError(type === 'pct' ? 'Percent must be between 1 and 90' : 'Enter the discount amount');
          const exp = str(b.expires, 10); if (exp && !/^\d{4}-\d{2}-\d{2}$/.test(exp)) throw new HttpError('Invalid expiry date');
          const old = M === 'PUT' ? s.coupons.find(c => c.code === str(seg[1], 30).toUpperCase()) : null;
          if (M === 'PUT' && !old) throw new HttpError('Coupon not found', 404);
          if (s.coupons.some(c => c.code === code && c !== old)) throw new HttpError('A coupon with this code already exists');
          const c = { code, type, value, minOrder: n(b.minOrder, 0), maxDiscount: n(b.maxDiscount, 0), maxUses: parseInt(b.maxUses, 10) || 0, onePerCustomer: !!b.onePerCustomer, expires: exp, active: b.active !== false, used: old ? old.used || 0 : 0, usedBy: old ? old.usedBy || [] : [], date: old ? old.date : now() };
          if (old) Object.assign(old, c); else s.coupons.unshift(c);
          await saveStore(env, s); return json({ ok: true });
        }
        if (M === 'DELETE' && seg[1]) { s.coupons = s.coupons.filter(c => c.code !== str(seg[1], 30).toUpperCase()); await saveStore(env, s); return json({ ok: true }); }
      }
      if (seg[0] === 'carts') {
        if (M === 'GET') {
          const cs = (await env.DB.prepare('SELECT data FROM carts ORDER BY date DESC LIMIT 300').all()).results.map(r => JSON.parse(r.data));
          const unpaid = (await env.DB.prepare("SELECT data FROM orders ORDER BY date DESC LIMIT 300").all()).results.map(r => JSON.parse(r.data)).filter(o => o.pay === 'ONLINE' && o.payStatus !== 'paid' && o.cancelled).slice(0, 100)
            .map(o => ({ id: o.id, mob: o.customer.mob, name: o.customer.name, city: o.customer.city, value: o.total, date: o.date, items: o.items.map(l => ({ name: l.name, w: l.w, q: l.q })), reason: o.cancelReason || 'Payment not completed' }));
          return json({ carts: cs, unpaid });
        }
        if (M === 'DELETE' && seg[1]) { await env.DB.prepare('DELETE FROM carts WHERE mob=?').bind(str(seg[1], 10)).run(); return json({ ok: true }); }
      }
      if (M === 'GET' && path === '/admin/customers') {
        const cs = (await env.DB.prepare('SELECT mob, name, email, date, last FROM customers ORDER BY date DESC').all()).results;
        const cnt = Object.fromEntries((await env.DB.prepare('SELECT mob, COUNT(*) AS n FROM orders GROUP BY mob').all()).results.map(r => [r.mob, r.n]));
        return json({ customers: cs.map(c => ({ ...c, orders: cnt[c.mob] || 0 })) });
      }
      if (seg[0] === 'messages') {
        if (M === 'GET') return json({ messages: (await env.DB.prepare('SELECT data FROM messages ORDER BY date DESC').all()).results.map(r => JSON.parse(r.data)), subscribers: s.subscribers });
        if (M === 'DELETE' && seg[1]) { await env.DB.prepare('DELETE FROM messages WHERE id=?').bind(seg[1]).run(); return json({ ok: true }); }
      }
      if (seg[0] === 'testimonials') {
        if (M === 'GET') return json({ testimonials: s.testimonials });
        if (M === 'POST') { const b = await body(), t = { id: ++s.seq.testimonial, name: str(b.name, 60), text: str(b.text, 500), stars: Math.min(5, Math.max(1, parseInt(b.stars, 10) || 5)) }; if (!t.name || !t.text) return fail('Name and review text are required'); s.testimonials.push(t); await saveStore(env, s); return json(t); }
        if (M === 'DELETE' && seg[1]) { s.testimonials = s.testimonials.filter(t => t.id !== +seg[1]); await saveStore(env, s); return json({ ok: true }); }
      }
      if (path === '/admin/settings') {
        if (M === 'GET') return json(adminSettings(s, env));
        if (M === 'PUT') {
          const b = await body(), n = (v, d) => { const x = Number(v); return x >= 0 && isFinite(x) ? x : d; }, st = s.settings;
          Object.assign(st, { storeName: str(b.storeName, 60) || st.storeName, phone: str(b.phone, 30), whatsapp: str(b.whatsapp, 15).replace(/\D/g, '') || st.whatsapp, email: str(b.email, 120), address: str(b.address, 300), shippingFee: n(b.shippingFee, st.shippingFee), freeShippingAbove: n(b.freeShippingAbove, st.freeShippingAbove), pricesIncludeGst: b.pricesIncludeGst !== false, lowStock: Math.floor(n(b.lowStock, st.lowStock)) });
          if ('codEnabled' in b) { st.codEnabled = b.codEnabled !== false; st.codFee = n(b.codFee, st.codFee); }
          if ('onlineEnabled' in b) st.onlineEnabled = b.onlineEnabled !== false;
          for (const k of ['instagram', 'facebook', 'youtube']) if (k in b) { const u = str(b[k], 200); if (u && !/^https:\/\/[^\s"<>]+$/.test(u)) throw new HttpError('Social links must start with https://'); st[k] = u; }
          if ('showPhone' in b) st.showPhone = !!b.showPhone;
          if ('announce' in b) st.announce = str(b.announce, 140);
          if ('onlineDiscountPct' in b) st.onlineDiscountPct = Math.min(90, Math.max(0, n(b.onlineDiscountPct, 10)));
          if ('rzpKeyId' in b && !env.RAZORPAY_KEY_ID) { const k = str(b.rzpKeyId, 60); if (k && !/^rzp_(test|live)_\w+$/.test(k)) throw new HttpError('Razorpay Key ID should start with rzp_live_ or rzp_test_'); st.rzpKeyId = k; }
          if (str(b.rzpKeySecret, 80)) st.rzpKeySecret = str(b.rzpKeySecret, 80);
          if (str(b.rzpWebhookSecret, 80)) st.rzpWebhookSecret = str(b.rzpWebhookSecret, 80);
          if (b.clearRzp) { st.rzpKeyId = ''; st.rzpKeySecret = ''; st.rzpWebhookSecret = ''; }
          if ('srEmail' in b) { st.srEmail = str(b.srEmail, 120); st.srPickup = str(b.srPickup, 60); st.srAuto = !!b.srAuto; st.srL = n(b.srL, 20); st.srB = n(b.srB, 15); st.srH = n(b.srH, 10); if (b.srPassword) st.srPassword = str(b.srPassword, 120); }
          if (b.clearSr) { st.srEmail = ''; st.srPassword = ''; await env.DB.prepare("DELETE FROM kv WHERE k='sr_token'").run(); }
          await saveStore(env, s); return json(adminSettings(s, env));
        }
      }
    }
    return fail('Not found', 404);
  } catch (e) {
    if (e instanceof HttpError) return fail(e.message, e.status);
    console.error(e); return fail('Something went wrong', 500);
  }
}
