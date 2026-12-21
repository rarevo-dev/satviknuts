# Satvik Nuts – Store + Admin Panel (Node.js)

**Orders:** customers place the order on the website → it is saved in Admin → Orders, and WhatsApp opens with the full order for **+91 83412 20820** (change the number in Admin → Settings).
Default prices for every product: 250 g ₹249 · 500 g ₹499 · 1 kg ₹1000 – change any price, photo or stock in Admin → Products.

> ⚠ This needs a Node.js host (VPS, Render, Railway). **GitHub Pages cannot run the admin panel.** Keep the code on GitHub and deploy from there.

### Easiest: Render (from GitHub)
1. Push this folder to a GitHub repo.
2. render.com → New → Web Service → pick the repo. Build: `npm install` · Start: `npm start`.
3. Add a **Disk** (e.g. 1 GB) mounted at `/var/data` and set env vars `DATA_DIR=/var/data/data`, `UPLOAD_DIR=/var/data/uploads`, `ADMIN_PASSWORD=your-password`, `TRUST_PROXY=1`. (Without a disk, orders and edits are lost on every redeploy.)
4. Settings → Custom Domains → add your domain and create the DNS record Render shows you. HTTPS is automatic.


Website, cart, checkout, **online payment (Razorpay)**, **Cash on Delivery**, order tracking and a full admin panel.

## Run it on your computer
```
npm install
npm start          # website: http://localhost:3000    admin: http://localhost:3000/admin
npm test           # checks the whole order + payment flow (uses a fake payment gateway)
```
Needs Node 18+. **Admin login:** `admin` / `admin123` – change it in *Settings* straight away
(or start with `ADMIN_PASSWORD="your-password" npm start` before the first run).

## Turn on online payment (UPI, cards, net banking, wallets)
1. Create a free account at **razorpay.com**. Use **Test mode** first (no real money).
2. Dashboard → Settings → API Keys → *Generate key*. Copy the **Key ID** and **Key Secret**.
3. Admin panel → **Settings → Payments** → paste both → *Save settings*. The checkout now shows "Pay online".
4. Dashboard → Settings → **Webhooks** → add `https://YOUR-DOMAIN/api/payments/webhook`, tick **payment.captured** and **order.paid**,
   choose a secret, and paste the same secret in *Webhook secret* in the admin panel. (This confirms orders even if a customer closes the page right after paying.)
5. Test with Razorpay's test UPI/card details, then complete KYC in Razorpay and swap in the **Live** keys (`rzp_live_…`).

Prefer not to store keys in the admin? Put them in `.env` (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`) – these override the admin fields.

**How payments are protected:** the server prices every order itself (browser prices are never trusted), a payment counts only after its
signature is verified with your secret, unpaid online orders release their stock automatically (immediately if the window is closed, otherwise after 30 min),
and a customer who pays after their order was released is flagged **Refund due** in the admin.

## Cash on Delivery
Admin → Settings → Payments: switch COD on/off and set an optional COD handling fee. COD orders show **Pay on delivery** and become **Paid** when you
mark the order *Delivered* (or press *Mark cash received*).

## Put it on your domain (with HTTPS)
You need a server/VPS (or a Node host like Render/Railway) and your domain's DNS pointed at it.
1. DNS: add an **A record** for `satviknuts.com` and `www` pointing to your server's IP.
2. Upload this folder, run `npm install --omit=dev`, copy `.env.example` to `.env` and set `DOMAIN=satviknuts.com`, `FORCE_HTTPS=1`, `TRUST_PROXY=1`.
3. HTTPS certificate – easiest is **Caddy** (`deploy/Caddyfile`, automatic free certificate). nginx + certbot version: `deploy/nginx.conf`.
4. Keep the app running with `deploy/satvik-nuts.service` (systemd) or `pm2 start server.js`.
5. `www.satviknuts.com` automatically redirects to `satviknuts.com`; http redirects to https; health check at `/healthz`.

## What the admin panel does
- **Products** – name, category, quality, SKU, description, ingredients, 4 images, pack sizes each with price, GST % and stock.
- **Inventory** – edit every pack's stock in one table.
- **Orders** – full GST breakdown, payment status (Paid / Pay on delivery / Awaiting payment / Refund due), 7 tracking steps, cancel (stock returns).
- **Messages**, **Reviews**, **Settings** (store details, shipping, GST mode, payments, password).

## Files
```
server.js           Express server + API (+ payments, domain/HTTPS handling)
public/index.html   the website          public/admin/   admin panel
data/db.json        ALL your data – back it up!        uploads/   product images
deploy/             Caddy, nginx and systemd examples  .env.example   settings template
scripts/            seed, smoke test (npm test)
```
Set `DATA_DIR` / `UPLOAD_DIR` if your host gives you a separate persistent disk – without one, data is lost on redeploy.
