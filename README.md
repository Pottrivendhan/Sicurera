# VaultX — Personal Digital Vault

**One Secure Space. Everything That Matters.**

VaultX is a multi-user, security-first Personal Digital Vault combining:
- **Password Manager** (client-side AES-256-GCM encrypted credentials, password generator, strength meter, auto-clearing clipboard)
- **Digital Certificate & Document Vault** (folder-based organization, nested breadcrumbs, PDF & image previews, expiry metadata, magic-byte upload validation, AES-256-GCM encrypted Cloudflare R2 / local storage)
- **Personal Information Vault** (structured categories with customizable sensitive/masked fields)
- **Secure Notes** (client-side encrypted Markdown notes with pinning, tagging, and live preview)
- **Privacy-Preserving Global Search** (HMAC-SHA256 blind-index search tokens so encrypted fields are searchable without decrypting user data on the server)

## Cloud-Free Architecture & Billing Protection

- **Frontend**: React + TypeScript + Vite → **Cloudflare Pages** (`frontend/public/_redirects`)
- **Object Storage**: Modular `StorageProvider` (`LocalStorageProvider` for dev, `CloudflareR2Provider` for production) → **Cloudflare R2** private bucket
- **Database**: PostgreSQL + Prisma ORM → **Supabase PostgreSQL** (or zero-setup embedded PGlite Postgres in local dev)
- **Billing Protection**: Enforces a 10 GB per-user quota and a shared **10 GB-month global free budget** (`ALLOW_PAID_STORAGE=false`) across all users so uploads are rejected (`413`) rather than incurring surprise cloud charges.

See [DEPLOYMENT.md](./DEPLOYMENT.md) for the complete Cloudflare R2 + Supabase + Cloudflare Pages setup and runtime compatibility audit.

## Two-Layer Zero-Knowledge Security Architecture

1. **Account Authentication Layer**: Account passwords are hashed on the backend with **Argon2id**, paired with HttpOnly `SameSite` session cookies, CSRF double-submit tokens, login rate limiting, progressive account lockout, and audit logging.
2. **Vault Encryption Layer**: A separate **Vault Master Password** derives a Key-Encryption-Key in the browser via **Argon2id (WebAssembly)** to wrap/unwrap a random 256-bit **AES-256-GCM** Data Encryption Key kept strictly in memory (never `localStorage`). A high-entropy 24-character **Recovery Key** is generated during setup for zero-knowledge recovery.

## Quick Start (Local Development)

Zero external database setup is required for local development (uses embedded PGlite PostgreSQL + `LocalStorageProvider` by default):

```bash
npm install
npm --prefix backend install
npm --prefix frontend install
npm --prefix backend run db:generate
npm run dev
```

- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:4000/api`

## Production Deployment (Cloudflare R2 + Supabase / Docker Compose)

- **Free Cloud Stack**: Follow [DEPLOYMENT.md](./DEPLOYMENT.md) using `.env.example`.
- **Docker Compose (Self-Hosted Postgres + MinIO)**:
  ```bash
  cp .env.example .env
  docker compose up --build -d
  ```

## Verification & Tests

```bash
npm run build
npm --prefix backend test
npm --prefix frontend test
```
