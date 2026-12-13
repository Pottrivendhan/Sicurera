# SICURERA — Zero-Knowledge Security & Migration Architecture

## 1. Zero-Knowledge Key Hierarchy

1. **Account Authentication Layer (Server-Verified)**
   - Account login passwords are hashed with **Argon2id** (`64 MiB`, `t=3`, `p=1`) on the backend and stored only as salted hashes (`passwordHash`).
   - Session tokens are random 256-bit values stored hashed (`SHA-256`) in PostgreSQL and issued via `HttpOnly`, `Secure` (production), `SameSite=Lax` cookies.

2. **Vault Encryption Layer (Client-Only Trusted Boundary)**
   - The **Vault Master Password** never leaves the browser and is never sent to or stored on the backend.
   - Local Key Derivation (`frontend/src/security/keyDerivation.ts`): **Argon2id** (WASM, `64 MiB`, `t=3`, `p=1`, unique 128-bit random salt per user) derives a 256-bit **Key Encryption Key (KEK)**.
   - Random 256-bit **Vault Encryption Key (VEK)** generated via `crypto.getRandomValues`, wrapped under the KEK using **AES-256-GCM** with unique 96-bit nonce and AAD (`sicurera:vek-wrap:v2:k<version>`).
   - **HKDF-SHA256 Purpose Separation** derives three independent subkeys from the VEK:
     - `recordsKey`: AES-256-GCM for credentials, secure notes, personal info, and document metadata (AAD-bound to resource type, key version, and record ID).
     - `filesKey`: AES-256-GCM used to wrap per-file random 256-bit File Encryption Keys (FEKs).
     - `searchKey`: HMAC-SHA256 key for privacy-preserving blind search tokens.
   - Unwrapped keys reside strictly in React memory (never `localStorage` or `sessionStorage`) and are wiped alongside the TanStack Query cache on vault lock or inactivity timeout.

## 2. Authenticated Chunked Document Encryption (`v3`)

- Every new document is encrypted in the browser (`frontend/src/security/encryptedFile.ts`) before upload using **`VX3\x01`** (`AES-256-GCM-CHUNKED`, 1 MiB chunks):
  - Dedicated random 256-bit per-file FEK wrapped by `filesKey` with AAD (`sicurera:fek-wrap:<docId>:v3`).
  - Unique 96-bit nonce per chunk and per-chunk AAD (`sicurera:file:<docId>:v3:<index>/<total>:<plainLen>`), preventing chunk reordering, truncation, or tampering.
- Direct-to-R2 presigned uploads (`POST /api/documents/upload-url` + `POST /api/documents/confirm-upload`) store ciphertext directly in private **Cloudflare R2**.
- Server-side `POST /api/documents/upload` rejects plaintext uploads (`HTTP 400`) when `clientEncrypted !== "true"`.

## 3. User-Controlled Key Recovery

- During vault initialization, a random 24-character recovery secret (`SR-XXXX-...`) is generated locally and used with Argon2id to wrap a recovery copy of the VEK (`recoveryWrappedKey`, `recoveryNonce`, `recoverySalt`, AAD `sicurera:recovery-wrap:v2:k<version>`).
- The recovery secret is shown once and requires explicit user confirmation.
- Changing the Master Password or recovering access re-wraps the same VEK without requiring document re-encryption or server-side decryption.
- If both the Master Password and Recovery Key are lost, encrypted vault contents cannot be recovered.

## 4. Metadata Privacy & Blind-Index Trade-Offs

- Document titles, original filenames, descriptions, tags, expiry dates, credential fields, and note contents are encrypted client-side before leaving the browser (`Documents.title` stores `"Encrypted Document"`).
- **Blind-index trade-off**: Optional HMAC-SHA256 `searchTokens` enable server-side filtering of encrypted records without plaintext exposure, but reveal token equality/frequency patterns to a database observer.
- Non-sensitive operational fields (`mimeType`, `fileSize`, `folderId`, `createdAt`) remain server-readable for quota enforcement and storage accounting.

## 5. Legacy `v1` Document Migration

- Existing `encryptionVersion = 1` documents (encrypted server-side under `FILE_ENCRYPTION_KEY`) remain isolated in `legacyDecryptV1Buffer` solely so authenticated, unlocked users can read and upgrade them individually (`Upgrade to ZK` in the UI → `POST /api/documents/:id/migrate-zk`), re-encrypting locally into `v3` chunked zero-knowledge format.
- Server-side mass migration is intentionally prohibited.

## 6. Threat Boundaries

Zero-knowledge encryption protects against database dumps, R2 object exposure, and curious server/storage operators. It **cannot** defend against a compromised endpoint, malicious browser extension, keylogger, or compromised CDN/JavaScript supply chain—mitigated operationally via strict CSP headers in `netlify.toml`, `HttpOnly` cookies, and dependency auditing.
