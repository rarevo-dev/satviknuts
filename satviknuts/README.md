# Satvik Nuts – Cloudflare Pages (free) – website + admin panel

- Website: `https://satviknuts.com`    Admin: `https://satviknuts.com/admin`
- Orders are saved in Admin → Orders and sent to WhatsApp (number in Admin → Settings).
- Data lives in a free Cloudflare D1 database. Tables and the 20 products are created automatically on the first visit.

## Setup (one time)
1. **GitHub:** upload everything in this folder (`index.html`, `admin`, `images`, `functions`, `_headers`, `robots.txt`, `README.md`) to the repo root.
2. **Database:** Cloudflare dashboard → Storage & Databases → **D1** → *Create database* → name `satviknuts-db`.
3. **Pages project:** Workers & Pages → Create → **Pages** → *Connect to Git* → pick the repo.
   - Framework preset: **None** · Build command: *(leave empty)* · Build output directory: *(leave empty)*
   - Save and Deploy (the first deploy will say "Database not connected" – that's expected).
4. **Connect the database:** Pages project → Settings → **Bindings** → Add → **D1 database** → Variable name **DB** → choose `satviknuts-db` → Save.
5. **Admin password:** Settings → **Variables and Secrets** → Add → type *Secret*, name `ADMIN_PASSWORD`, value = your password → Save.
6. **Redeploy:** Deployments → latest → ⋯ → *Retry deployment*.
7. Open `your-project.pages.dev/admin`, log in as `admin` + your password.
   (ADMIN_PASSWORD is only used the very first time; later change the password in Admin → Settings.)
8. **Domain:** Pages project → Custom domains → add `satviknuts.com` (and `www.satviknuts.com`). Easiest if the domain's DNS is on Cloudflare.

Photos uploaded in the admin are resized automatically and stored in D1.
