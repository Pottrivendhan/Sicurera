# SICURERA — Full-Stack Netlify + Supabase + Cloudflare R2 Deployment Guide

SICURERA deploys **both** the React/Vite frontend and the `/api/*` backend together on **Netlify** (CDN + Netlify Functions), backed by **Supabase PostgreSQL** and **Cloudflare R2** private object storage.

---

## 1. Architecture Overview

- **Frontend**: React + TypeScript + Vite (`frontend/` → published from `dist/` via `netlify.toml`)
- **Backend API**: Netlify Functions v2 (`netlify/functions/api.ts` registered at `/api/*`) bridging directly to the Express + Prisma + Argon2id + R2 backend (`backend/src/`)
- **Database**: Supabase PostgreSQL (`USE_PGLITE=false`, `DATABASE_URL=...`)
- **Object Storage**: Cloudflare R2 Private Bucket (`STORAGE_DRIVER=r2`, direct browser-to-R2 encrypted presigned uploads via `/api/documents/upload-url` + `/api/documents/confirm-upload`, bypassing Netlify's 6 MB payload limit)

---

## 2. Netlify Configuration (`netlify.toml`)

`netlify.toml` at the repository root configures:
- `command = "npm run build"`
- `publish = "dist"`
- `directory = "netlify/functions"`
- `node_bundler = "esbuild"` with `external_node_modules = ["argon2", "@prisma/client", "@electric-sql/pglite"]`
- SPA fallback `/* -> /index.html` (`200`), while `netlify/functions/api.ts` handles `/api/*` first.

---

## 3. Netlify Environment Variables

Open **Netlify Dashboard → SICURERA → Project configuration → Environment variables** and add:

| Variable | Purpose |
| :--- | :--- |
| `NODE_ENV` | `production` |
| `USE_PGLITE` | `false` |
| `DATABASE_URL` | Supabase **Session Pooler** URI (`postgresql://postgres.<PROJECT_REF>:<PASSWORD>@aws-1-ap-northeast-1.pooler.supabase.com:5432/postgres?sslmode=require`) — *required for IPv4 AWS Lambda compatibility on Netlify and compatible with Prisma 6.4.1 without `DIRECT_URL`* |
| `SESSION_SECRET` | 64-char random secret for session signing |
| `CSRF_SECRET` | 64-char random secret for CSRF protection |
| `FILE_ENCRYPTION_KEY` | 64-char hex key (separate from R2 credentials) |
| `SIGNED_URL_SECRET` | 64-char random secret for signed upload/download tokens |
| `BLIND_INDEX_PEPPER` | 64-char random secret for blind search indexing |
| `STORAGE_DRIVER` | `r2` |
| `R2_ACCOUNT_ID` | Cloudflare account ID |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 S3 access key |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 S3 secret key |
| `R2_BUCKET_NAME` | Private R2 bucket name |
| `R2_ENDPOINT` | `https://<R2_ACCOUNT_ID>.r2.cloudflarestorage.com` |
| `USER_STORAGE_QUOTA_GB` | `10` |
| `GLOBAL_STORAGE_BUDGET_GB` | `10` |
| `ALLOW_PAID_STORAGE` | `false` |

> **Security**: Never prefix server secrets (`DATABASE_URL`, `SESSION_SECRET`, `CSRF_SECRET`, `R2_SECRET_ACCESS_KEY`, etc.) with `VITE_`. Keep `VITE_API_URL=/api` (or unset, since `/api` is the default).

### Cloudflare R2 Bucket CORS Policy (Required for Direct Browser-to-R2 Uploads)

In **Cloudflare Dashboard → R2 → Your Bucket → Settings → CORS Policy**, allow `PUT` and `GET` from `https://sicurera.netlify.app`:

```json
[
  {
    "AllowedOrigins": ["https://sicurera.netlify.app", "http://localhost:5173"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["Content-Type", "x-amz-meta-vaultx_encrypted"],
    "MaxAgeSeconds": 300
  }
]
```

---

## 4. Production Verification Checklist

After deploying on Netlify:
1. `GET https://sicurera.netlify.app/api/health` → `200 OK` JSON `{ "success": true, "service": "SICURERA API", "status": "online" }`
2. `GET https://sicurera.netlify.app/api/auth/me` (signed out) → `401 Unauthorized` JSON (never `index.html`), `Cache-Control: no-store`
3. `GET https://sicurera.netlify.app/api/auth/csrf` → `200 OK` JSON with `vaultx_csrf` cookie
4. Register, Sign In, Unlock Vault, Create Folder, Upload Document, and Sign Out.
