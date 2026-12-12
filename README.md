# Dune Music — Warm Sand Streaming on Cloudflare Workers, D1 & R2

Full-stack, low-latency music streaming web application in a **Dune & Warm Sand** glassmorphic aesthetic, powered by **Cloudflare Workers (Hono)**, **Cloudflare D1 (SQLite)**, **Cloudflare R2 (object storage)**, and **React 19 + Vite**.

---

## 1. Quick Start (Local Full-Stack with Emulated Cloudflare D1 + R2)

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (`http://localhost:5173`).
On first request, the Worker automatically initializes all D1 tables and synthesizes **6 starter WAV tracks + SVG dune cover art** into local R2 storage so streaming, byte-range scrubbing, favorites, playlists, smart queue, and lock flows work immediately.

---

## 2. Connecting Your Cloudflare Account 

1. Authenticate Wrangler with your Cloudflare account:
   ```bash
   npx wrangler login
   ```
2. Create the remote **D1 Database** and **R2 Bucket**:
   ```bash
   npx wrangler d1 create dune_music_db
   npx wrangler r2 bucket create dune-music-media
   ```
3. Paste the generated `database_id` into `wrangler.toml`.
4. Apply the SQL schema migrations remotely:
   ```bash
   npm run db:migrate:remote
   ```
5. Build and deploy:
   ```bash
   npm run deploy
   ```

---

## 3. Security Locks (PBKDF2-SHA256)

- **Global Lock** (`scope = 'global'`): Disabled by default (toggleable from the top header **Global Lock** button). Passcode is set via `GLOBAL_LOCK_PASSCODE` in `.dev.vars` locally and as a Cloudflare Worker secret in production. Supports auto-lock timer and pause/continue playback.
- **Dashboard Lock** (`scope = 'dashboard'`): Enabled by default to protect Creator Studio analytics, moderation, and algorithm sliders. Passcode is set via `DASHBOARD_LOCK_PASSCODE` in `.dev.vars` locally and as a Cloudflare Worker secret in production.
- Both store per-scope 16-byte random salts + 100,000-iteration PBKDF2-SHA256 hashes in `lock_states`, enforce brute-force cooldowns (`max_attempts = 5`), and issue short-lived hashed session tokens in `lock_sessions`.

> Passcodes are never stored in source code or committed to version control. See `.dev.vars.example` for the required environment variable names.
