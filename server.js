const express = require('express'), multer = require('multer'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const { build, CATS, hashPw } = require('./scripts/seed');

/* ---------- .env file (no extra package needed) ---------- */
try {
  fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/).forEach(l => {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !l.trim().startsWith('#') && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  });
} catch (e) { /* no .env file – that is fine */ }

const PORT = process.env.PORT || 3000;
const ROOT = __dirname, DATA = process.env.DATA_DIR || path.join(ROOT, 'data'), UP = process.env.UPLOAD_DIR || path.join(ROOT, 'uploads');
fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(UP, { recursive: true });
const DBF = path.join(DATA, 'db.json');

/* ---------- tiny JSON database (atomic writes) ---------- */
let db;
if (fs.existsSync(DBF)) db = JSON.parse(fs.readFileSync(DBF, 'utf8'));
else { db = build(); save(); console.log('First run: database created from the original product list.'); }
function save() { const t = DBF + '.tmp'; fs.writeFileSync(t, JSON.stringify(db, null, 2)); fs.renameSync(t, DBF); }
if (db.admin.defaultPassword) console.warn('\n  ⚠  Admin is using the DEFAULT password "admin123". Log in and change it (Settings), or start with ADMIN_PASSWORD=...\n');

const STEPS = ['Order Placed', 'Order Confirmed', 'Processing', 'Packed', 'Shipped', 'Out for Delivery', 'Delivered'];
const IMG_RE = /^\/uploads\/[\w\-./]+$/;
const r2 = n => Math.round(n * 100) / 100;
const str = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
const fail = (res, msg, code = 400) => res.status(code).json({ error: msg });
const safeEq = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };

/* payment settings defaults + old orders (made before online payment existed) */
db.settings = { codEnabled: true, codFee: 0, onlineEnabled: true, rzpKeyId: '', rzpKeySecret: '', rzpWebhookSecret: '', ...db.settings };
db.orders.forEach(o => { if (!o.payStatus) o.payStatus = o.pay === 'COD' ? (o.status === 6 ? 'paid' : 'due') : 'paid'; });

/* Razorpay credentials: environment variables win over keys saved in the admin panel */
const rzp = () => {
  const s = db.settings;
  const id = process.env.RAZORPAY_KEY_ID || s.rzpKeyId, sec = process.env.RAZORPAY_KEY_SECRET || s.rzpKeySecret, wh = process.env.RAZORPAY_WEBHOOK_SECRET || s.rzpWebhookSecret;
  return { id, sec, wh, on: !!(id && sec && s.onlineEnabled) };
};
const restock = o => o.items.forEach(l => { const v = db.products.find(p => p.id === l.id)?.variants.find(v => v.label === l.w); if (v) v.stock += l.q; });

const app = express();
app.disable('x-powered-by');
/* ---------- domain, HTTPS and proxy ---------- */
const tp = process.env.TRUST_PROXY || '';
app.set('trust proxy', /^\d+$/.test(tp) ? +tp : (tp || false));
const DOMAIN = (process.env.DOMAIN || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
const FORCE_HTTPS = process.env.FORCE_HTTPS === '1';
app.get('/healthz', (req, res) => res.type('text').send('ok'));
app.get('/robots.txt', (req, res) => res.type('text').send('User-agent: *\nDisallow: /admin\nDisallow: /api/\n'));
app.use((req, res, next) => {
  const host = (req.hostname || '').toLowerCase(), local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
  const www = !!DOMAIN && host === 'www.' + DOMAIN;
  if (!local && ((FORCE_HTTPS && !req.secure) || www))
    return res.redirect(301, (FORCE_HTTPS || req.secure ? 'https' : 'http') + '://' + (www ? DOMAIN : req.headers.host) + req.originalUrl);
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.use(express.json({ limit: '200kb', verify: (req, res, buf) => { if (req.originalUrl.startsWith('/api/payments/webhook')) req.rawBody = buf; } }));
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' }); next(); });

/* ---------- admin auth (signed cookie) ---------- */
const sign = o => { const b = Buffer.from(JSON.stringify(o)).toString('base64url'); return b + '.' + crypto.createHmac('sha256', db.secret).update(b).digest('base64url'); };
const verify = t => {
  if (!t) return null; const [b, s] = t.split('.'); if (!b || !s) return null;
  const e = crypto.createHmac('sha256', db.secret).update(b).digest('base64url');
  if (s.length !== e.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(e))) return null;
  try { const o = JSON.parse(Buffer.from(b, 'base64url').toString()); return o.exp > Date.now() ? o : null; } catch { return null; }
};
const cookie = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=').map(decodeURIComponent)).filter(a => a[0]));
const auth = (req, res, next) => verify(cookie(req).pg_admin) ? next() : fail(res, 'Please log in', 401);
const tries = new Map();

app.post('/api/admin/login', (req, res) => {
  const ip = req.ip, t = tries.get(ip) || { n: 0, at: Date.now() };
  if (Date.now() - t.at > 15 * 60e3) { t.n = 0; t.at = Date.now(); }
  if (t.n >= 10) return fail(res, 'Too many attempts. Try again in 15 minutes.', 429);
  const { user, password } = req.body || {};
  const ok = user === db.admin.user && typeof password === 'string' &&
    crypto.timingSafeEqual(Buffer.from(hashPw(password, db.admin.salt)), Buffer.from(db.admin.hash));
  if (!ok) { t.n++; tries.set(ip, t); return fail(res, 'Wrong username or password', 401); }
  tries.delete(ip);
  res.cookie('pg_admin', sign({ exp: Date.now() + 12 * 3600e3 }), { httpOnly: true, sameSite: 'strict', maxAge: 12 * 3600e3, secure: req.secure });
  res.json({ ok: true, defaultPassword: !!db.admin.defaultPassword });
});
app.post('/api/admin/logout', (req, res) => { res.clearCookie('pg_admin'); res.json({ ok: true }); });
app.get('/api/admin/me', auth, (req, res) => res.json({ ok: true, user: db.admin.user, defaultPassword: !!db.admin.defaultPassword }));
app.put('/api/admin/password', auth, (req, res) => {
  const { current, next } = req.body || {};
  if (hashPw(String(current || ''), db.admin.salt) !== db.admin.hash) return fail(res, 'Current password is wrong');
  if (typeof next !== 'string' || next.length < 8) return fail(res, 'New password must be at least 8 characters');
  db.admin.salt = crypto.randomBytes(16).toString('hex'); db.admin.hash = hashPw(next, db.admin.salt); db.admin.defaultPassword = false; save(); res.json({ ok: true });
});

/* ---------- public API used by the website ---------- */
const pubProduct = p => ({
  id: p.id, name: p.name, cat: p.cat, sku: p.sku, quality: p.quality, description: p.description, ingredients: p.ingredients,
  images: p.images.filter(Boolean), variants: p.variants.map(v => ({ label: v.label, price: v.price, gst: v.gst, stock: v.stock })),
});
app.get('/api/store', (req, res) => {
  const s = db.settings;
  res.set('Cache-Control', 'no-store');
  res.json({
    settings: { storeName: s.storeName, phone: s.phone, whatsapp: s.whatsapp || '918341220820', email: s.email, address: s.address, shippingFee: s.shippingFee, freeShippingAbove: s.freeShippingAbove, pricesIncludeGst: s.pricesIncludeGst, codEnabled: s.codEnabled !== false, codFee: s.codFee || 0, onlineEnabled: rzp().on },
    categories: CATS, products: db.products.filter(p => p.active).map(pubProduct), testimonials: db.testimonials,
  });
});

function priceOrder(items, method) {
  const merged = new Map();
  for (const it of Array.isArray(items) ? items : []) {
    const q = parseInt(it.q, 10); if (!(q >= 1 && q <= 99)) throw new Error('Invalid quantity');
    const k = it.id + '|' + it.w; merged.set(k, { id: +it.id, w: String(it.w), q: (merged.get(k)?.q || 0) + q });
  }
  if (!merged.size) throw new Error('Your cart is empty');
  const incl = db.settings.pricesIncludeGst, lines = [];
  for (const it of merged.values()) {
    const p = db.products.find(x => x.id === it.id && x.active), v = p && p.variants.find(v => v.label === it.w);
    if (!v) throw new Error('An item in your cart is no longer available. Please review your cart.');
    if (v.stock < it.q) throw new Error(v.stock > 0 ? `Only ${v.stock} left of ${p.name} (${v.label})` : `${p.name} (${v.label}) is out of stock`);
    const amount = r2(v.price * it.q), gst = r2(incl ? amount * v.gst / (100 + v.gst) : amount * v.gst / 100);
    lines.push({ id: p.id, name: p.name, sku: p.sku, w: v.label, q: it.q, price: v.price, gstRate: v.gst, amount, gst, image: p.images[0] || '' });
  }
  const subtotal = r2(lines.reduce((s, l) => s + l.amount, 0)), gst = r2(lines.reduce((s, l) => s + l.gst, 0));
  const s = db.settings, shipping = s.freeShippingAbove > 0 && subtotal >= s.freeShippingAbove ? 0 : s.shippingFee;
  const codFee = method === 'COD' ? (s.codFee || 0) : 0;
  return { lines, subtotal, gst, shipping, codFee, total: r2(subtotal + (incl ? 0 : gst) + shipping + codFee) };
}

app.post('/api/orders', async (req, res) => {
  const b = req.body || {}, c = b.customer || {}, E = {};
  const cu = { name: str(c.name, 80), mob: str(c.mob, 10), email: str(c.email, 120), house: str(c.house, 120), street: str(c.street, 200), city: str(c.city, 80), state: str(c.state, 80), pin: str(c.pin, 6), land: str(c.land, 120) };
  if (cu.name.length < 2) E.name = 1; if (!/^[6-9]\d{9}$/.test(cu.mob)) E.mob = 1; if (cu.email && !/^\S+@\S+\.\S+$/.test(cu.email)) E.email = 1;
  ['house', 'street', 'city', 'state'].forEach(k => { if (!cu[k]) E[k] = 1; }); if (!/^\d{6}$/.test(cu.pin)) E.pin = 1;
  if (Object.keys(E).length) return fail(res, 'Please check your delivery details');
  const method = b.pay === 'ONLINE' ? 'ONLINE' : 'COD', st = db.settings, rz = rzp();
  if (method === 'COD' && st.codEnabled === false) return fail(res, 'Cash on Delivery is not available right now');
  if (method === 'ONLINE' && !rz.on) return fail(res, 'Online payment is not available right now');
  let po; try { po = priceOrder(b.items, method); } catch (e) { return fail(res, e.message); }
  po.lines.forEach(l => { db.products.find(p => p.id === l.id).variants.find(v => v.label === l.w).stock -= l.q; });
  let id; do { id = 'SN' + Date.now().toString(36).toUpperCase() + crypto.randomBytes(1).toString('hex').toUpperCase(); } while (db.orders.some(o => o.id === id));
  const o = { id, customer: cu, items: po.lines, subtotal: po.subtotal, gst: po.gst, shipping: po.shipping, codFee: po.codFee, total: po.total, gstIncluded: db.settings.pricesIncludeGst, payNote: str(b.payNote, 40), pay: method, payStatus: method === 'COD' ? 'due' : 'pending', status: 0, cancelled: false, date: new Date().toISOString() };
  db.orders.push(o); save();
  if (method === 'COD') return res.json({ id, total: po.total, pay: 'COD' });
  try {
    const r = await rzpCreate(Math.round(po.total * 100), id);
    o.rzpOrderId = r.id; save();
    res.json({ id, total: po.total, pay: 'ONLINE', razorpay: { key: rz.id, orderId: r.id, amount: r.amount, name: st.storeName } });
  } catch (e) {
    restock(o); o.cancelled = true; o.payStatus = 'unpaid'; o.cancelReason = 'Could not reach payment gateway'; save();
    console.error('Razorpay order failed:', e.message);
    fail(res, 'Could not start the payment. Please try again, or choose another payment method.', 502);
  }
});
app.get('/api/orders/track', (req, res) => {
  const o = db.orders.find(o => o.id === String(req.query.id || '').trim().toUpperCase() && o.customer.mob === String(req.query.mob || '').trim());
  if (!o) return fail(res, 'No order found for that ID and mobile number.', 404);
  res.json({ id: o.id, total: o.total, pay: o.pay, payStatus: o.payStatus, status: o.status, cancelled: o.cancelled, steps: STEPS, date: o.date });
});

/* ---------- online payment (Razorpay) ---------- */
async function rzpCreate(amountPaise, receipt) {
  const c = rzp(), base = process.env.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1';
  const r = await fetch(base + '/orders', {
    method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(c.id + ':' + c.sec).toString('base64') },
    body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes: { order: receipt } }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.id) throw new Error((j.error && j.error.description) || 'Gateway error ' + r.status);
  return j;
}
function markPaid(o, paymentId) {
  if (o.payStatus === 'paid' || o.payStatus === 'refund_due' || o.payStatus === 'refunded') return;
  o.paymentId = String(paymentId || ''); o.paidAt = new Date().toISOString();
  if (o.cancelled) o.payStatus = 'refund_due';          // paid after we had already released the order
  else { o.payStatus = 'paid'; if (o.status === 0) o.status = 1; }   // paid orders are auto-confirmed
  save();
}
app.post('/api/payments/verify', (req, res) => {
  const b = req.body || {}, c = rzp(), o = db.orders.find(x => x.id === String(b.id || ''));
  if (!o || o.pay !== 'ONLINE' || !c.sec || !o.rzpOrderId || o.rzpOrderId !== b.razorpay_order_id) return fail(res, 'Order not found', 404);
  const exp = crypto.createHmac('sha256', c.sec).update(o.rzpOrderId + '|' + String(b.razorpay_payment_id || '')).digest('hex');
  if (!safeEq(exp, b.razorpay_signature || '')) return fail(res, 'Payment could not be verified', 400);
  markPaid(o, b.razorpay_payment_id); res.json({ ok: true, id: o.id });
});
// customer closed the payment window without paying: release the stock straight away
app.post('/api/payments/abandon', (req, res) => {
  const b = req.body || {}, o = db.orders.find(x => x.id === String(b.id || ''));
  if (o && o.pay === 'ONLINE' && o.payStatus === 'pending' && !o.cancelled && o.rzpOrderId === b.razorpay_order_id) {
    restock(o); o.cancelled = true; o.payStatus = 'unpaid'; o.cancelReason = 'Payment not completed'; save();
  }
  res.json({ ok: true });
});
// Razorpay -> server confirmation (covers customers who close the browser right after paying)
app.post('/api/payments/webhook', (req, res) => {
  const c = rzp(), sig = req.get('x-razorpay-signature');
  if (!c.wh || !req.rawBody || !sig) return fail(res, 'Webhook not configured', 400);
  if (!safeEq(crypto.createHmac('sha256', c.wh).update(req.rawBody).digest('hex'), sig)) return fail(res, 'Bad signature', 400);
  const ev = req.body || {}, pay = ev.payload && ev.payload.payment && ev.payload.payment.entity;
  if ((ev.event === 'payment.captured' || ev.event === 'order.paid') && pay) {
    const o = db.orders.find(x => x.rzpOrderId === pay.order_id);
    if (o && pay.status === 'captured' && pay.amount === Math.round(o.total * 100)) markPaid(o, pay.id);
  }
  res.json({ ok: true });
});
function sweepUnpaid() {
  const cut = Date.now() - 30 * 60e3; let n = 0;
  db.orders.forEach(o => { if (o.pay === 'ONLINE' && o.payStatus === 'pending' && !o.cancelled && new Date(o.date).getTime() < cut) { restock(o); o.cancelled = true; o.payStatus = 'unpaid'; o.cancelReason = 'Payment not completed'; n++; } });
  if (n) save();
}

app.post('/api/messages', (req, res) => {
  const b = req.body || {}, m = { id: crypto.randomUUID(), name: str(b.name, 80), phone: str(b.phone, 20), email: str(b.email, 120), message: str(b.message, 2000), date: new Date().toISOString() };
  if (!m.name || !m.message) return fail(res, 'Name and message are required');
  if (db.messages.length > 5000) return fail(res, 'Inbox is full', 503);
  db.messages.push(m); save(); res.json({ ok: true });
});
app.post('/api/subscribe', (req, res) => {
  const e = str(req.body && req.body.email, 120).toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(e)) return fail(res, 'Enter a valid email');
  if (!db.subscribers.some(s => s.email === e)) { db.subscribers.push({ email: e, date: new Date().toISOString() }); save(); }
  res.json({ ok: true });
});

/* ---------- image upload ---------- */
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const upload = multer({
  storage: multer.diskStorage({ destination: UP, filename: (r, f, cb) => cb(null, Date.now().toString(36) + crypto.randomBytes(5).toString('hex') + EXT[f.mimetype]) }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (r, f, cb) => EXT[f.mimetype] ? cb(null, true) : cb(new Error('Only JPG, PNG, WEBP or GIF images are allowed')),
});
app.post('/api/admin/upload', auth, (req, res) => upload.single('image')(req, res, err => {
  if (err) return fail(res, err.code === 'LIMIT_FILE_SIZE' ? 'Image is larger than 5 MB' : err.message);
  if (!req.file) return fail(res, 'No image received');
  res.json({ url: '/uploads/' + req.file.filename });
}));
const dropFile = url => { if (url && IMG_RE.test(url) && !url.startsWith('/uploads/seed/')) fs.unlink(path.join(UP, url.slice('/uploads/'.length)), () => {}); };

/* ---------- admin: products ---------- */
function cleanProduct(b, id) {
  const name = str(b.name, 120); if (!name) throw new Error('Product name is required');
  if (!CATS[b.cat]) throw new Error('Choose a category');
  const images = [0, 1, 2, 3].map(i => { const u = str((b.images || [])[i], 200); if (u && !IMG_RE.test(u)) throw new Error('Invalid image'); return u; });
  const seen = new Set(), variants = (Array.isArray(b.variants) ? b.variants : []).map(v => {
    const label = str(v.label, 30), price = Number(v.price), gst = Number(v.gst), stock = Number(v.stock);
    if (!label) throw new Error('Every price row needs a pack size (e.g. 250 g)');
    if (seen.has(label.toLowerCase())) throw new Error(`Pack size "${label}" is listed twice`); seen.add(label.toLowerCase());
    if (!(price >= 0) || !isFinite(price)) throw new Error(`Enter a valid price for ${label}`);
    if (!(gst >= 0 && gst <= 28)) throw new Error(`GST % for ${label} must be between 0 and 28`);
    if (!Number.isInteger(stock) || stock < 0) throw new Error(`Stock for ${label} must be a whole number`);
    return { label, price: r2(price), gst, stock };
  });
  const active = b.active !== false;
  if (active && !images[0]) throw new Error('Add at least the main image (image 1) before publishing');
  let sku = str(b.sku, 30) || ('SN-' + String(id).padStart(3, '0'));
  if (db.products.some(p => p.sku.toLowerCase() === sku.toLowerCase() && p.id !== id)) throw new Error(`SKU ${sku} is already used`);
  return { name, cat: b.cat, sku, quality: str(b.quality, 60), description: str(b.description, 2000), ingredients: (Array.isArray(b.ingredients) ? b.ingredients : []).map(x => str(x, 60)).filter(Boolean).slice(0, 40), images, variants, active };
}
app.get('/api/admin/products', auth, (req, res) => res.json({ products: db.products, categories: CATS }));
app.post('/api/admin/products', auth, (req, res) => {
  try { const id = db.seq.product + 1, c = cleanProduct(req.body || {}, id); db.seq.product = id; const now = new Date().toISOString(); const p = { id, ...c, createdAt: now, updatedAt: now }; db.products.push(p); save(); res.json(p); } catch (e) { fail(res, e.message); }
});
app.put('/api/admin/products/:id', auth, (req, res) => {
  const p = db.products.find(x => x.id === +req.params.id); if (!p) return fail(res, 'Not found', 404);
  try { const c = cleanProduct(req.body || {}, p.id); p.images.forEach(u => { if (u && !c.images.includes(u)) dropFile(u); }); Object.assign(p, c, { updatedAt: new Date().toISOString() }); save(); res.json(p); } catch (e) { fail(res, e.message); }
});
app.delete('/api/admin/products/:id', auth, (req, res) => {
  const i = db.products.findIndex(x => x.id === +req.params.id); if (i < 0) return fail(res, 'Not found', 404);
  db.products[i].images.forEach(dropFile); db.products.splice(i, 1); save(); res.json({ ok: true });
});
app.patch('/api/admin/inventory', auth, (req, res) => {
  const { id, label, stock } = req.body || {}, p = db.products.find(x => x.id === +id), v = p && p.variants.find(v => v.label === label), n = Number(stock);
  if (!v) return fail(res, 'Not found', 404); if (!Number.isInteger(n) || n < 0) return fail(res, 'Stock must be a whole number');
  v.stock = n; p.updatedAt = new Date().toISOString(); save(); res.json({ ok: true });
});

/* ---------- admin: orders, messages, reviews, settings ---------- */
app.get('/api/admin/orders', auth, (req, res) => res.json({ orders: [...db.orders].reverse(), steps: STEPS }));
app.patch('/api/admin/orders/:id', auth, (req, res) => {
  const o = db.orders.find(x => x.id === req.params.id); if (!o) return fail(res, 'Not found', 404);
  const ps = req.body && req.body.payStatus;
  if (ps) {   // payment bookkeeping done by the owner
    if (ps === 'paid' && o.pay === 'COD' && !o.cancelled) { o.payStatus = 'paid'; o.paidAt = new Date().toISOString(); }
    else if (ps === 'refunded' && o.payStatus === 'refund_due') o.payStatus = 'refunded';
    else return fail(res, 'That payment change is not allowed');
    save(); return res.json(o);
  }
  if (o.cancelled) return fail(res, 'A cancelled order cannot be changed');
  const s = req.body && req.body.status;
  if (s === 'cancelled') {
    if (o.status === 6) return fail(res, 'A delivered order cannot be cancelled');
    restock(o); o.cancelled = true; o.payStatus = o.payStatus === 'paid' ? 'refund_due' : 'unpaid';
  } else { const n = Number(s); if (!Number.isInteger(n) || n < 0 || n > 6) return fail(res, 'Invalid status'); o.status = n; if (n === 6 && o.pay === 'COD') o.payStatus = 'paid'; }
  save(); res.json(o);
});
app.get('/api/admin/dashboard', auth, (req, res) => {
  const live = db.orders.filter(o => !o.cancelled), low = [];
  db.products.forEach(p => p.variants.forEach(v => { if (v.stock <= db.settings.lowStock) low.push({ id: p.id, name: p.name, label: v.label, stock: v.stock }); }));
  res.json({
    products: db.products.length, active: db.products.filter(p => p.active).length, orders: db.orders.length, newOrders: live.filter(o => o.status === 0 && o.payStatus !== 'pending').length, refundDue: db.orders.filter(o => o.payStatus === 'refund_due').length,
    revenue: r2(live.reduce((s, o) => s + o.total, 0)), gstCollected: r2(live.reduce((s, o) => s + o.gst, 0)), messages: db.messages.length, subscribers: db.subscribers.length,
    lowStock: low, noPrice: db.products.filter(p => !p.variants.length).map(p => ({ id: p.id, name: p.name })), recent: [...db.orders].reverse().slice(0, 6),
  });
});
app.get('/api/admin/messages', auth, (req, res) => res.json({ messages: [...db.messages].reverse(), subscribers: db.subscribers }));
app.delete('/api/admin/messages/:id', auth, (req, res) => { db.messages = db.messages.filter(m => m.id !== req.params.id); save(); res.json({ ok: true }); });
app.get('/api/admin/testimonials', auth, (req, res) => res.json({ testimonials: db.testimonials }));
app.post('/api/admin/testimonials', auth, (req, res) => {
  const b = req.body || {}, t = { id: ++db.seq2.testimonial, name: str(b.name, 60), text: str(b.text, 500), stars: Math.min(5, Math.max(1, parseInt(b.stars, 10) || 5)) };
  if (!t.name || !t.text) return fail(res, 'Name and review text are required'); db.testimonials.push(t); save(); res.json(t);
});
app.delete('/api/admin/testimonials/:id', auth, (req, res) => { db.testimonials = db.testimonials.filter(t => t.id !== +req.params.id); save(); res.json({ ok: true }); });
const adminSettings = () => {
  const { rzpKeySecret, rzpWebhookSecret, ...s } = db.settings, c = rzp();
  return { ...s, rzpKeyId: c.id || '', rzpSecretSet: !!c.sec, rzpWebhookSet: !!c.wh, rzpFromEnv: !!process.env.RAZORPAY_KEY_ID, rzpLive: /^rzp_live_/.test(c.id || ''), rzpReady: c.on, domain: DOMAIN };
};
app.get('/api/admin/settings', auth, (req, res) => res.json(adminSettings()));
app.put('/api/admin/settings', auth, (req, res) => {
  const b = req.body || {}, n = (v, d) => { const x = Number(v); return x >= 0 && isFinite(x) ? x : d; }, s = db.settings;
  Object.assign(s, { storeName: str(b.storeName, 60) || s.storeName, phone: str(b.phone, 30), whatsapp: str(b.whatsapp, 15).replace(/\D/g, '') || s.whatsapp, email: str(b.email, 120), address: str(b.address, 300), shippingFee: n(b.shippingFee, s.shippingFee), freeShippingAbove: n(b.freeShippingAbove, s.freeShippingAbove), pricesIncludeGst: b.pricesIncludeGst !== false, lowStock: Math.floor(n(b.lowStock, s.lowStock)) });
  if ('codEnabled' in b) { s.codEnabled = b.codEnabled !== false; s.codFee = n(b.codFee, s.codFee); s.onlineEnabled = b.onlineEnabled !== false; }
  if (b.clearRzp) { s.rzpKeyId = s.rzpKeySecret = s.rzpWebhookSecret = ''; }
  else {
    if (!process.env.RAZORPAY_KEY_ID && 'rzpKeyId' in b) s.rzpKeyId = str(b.rzpKeyId, 60);
    if (str(b.rzpKeySecret, 80)) s.rzpKeySecret = str(b.rzpKeySecret, 80);
    if (str(b.rzpWebhookSecret, 80)) s.rzpWebhookSecret = str(b.rzpWebhookSecret, 80);
  }
  save(); res.json(adminSettings());
});

/* ---------- static files ---------- */
app.use('/uploads', express.static(UP, { maxAge: '7d', index: false, dotfiles: 'deny' }));
app.use('/admin', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'] }));
app.use('/api', (req, res) => fail(res, 'Not found', 404));
app.use((err, req, res, next) => { console.error(err); fail(res, 'Something went wrong', 500); });

sweepUnpaid(); setInterval(sweepUnpaid, 5 * 60e3).unref();
app.listen(PORT, () => console.log(`Satvik Nuts running →  Website: http://localhost:${PORT}   Admin: http://localhost:${PORT}/admin`));
