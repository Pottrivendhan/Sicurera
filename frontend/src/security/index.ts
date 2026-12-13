export * from './cryptoTypes';
export * from './keyDerivation';
export * from './encryption';
export * from './decryption';
export * from './recovery';
export * from './vaultKeyManager';
export * from './encryptedFile';

function extractNormalizedTerms(inputs: Array<string | undefined | null>): string[] {
  const set = new Set<string>();
  for (const input of inputs) {
    if (!input) continue;
    const cleaned = input.toLowerCase().replace(/[^a-z0-9._-]+/g, ' ').trim();
    if (!cleaned) continue;
    for (const word of cleaned.split(/\s+/)) {
      if (word.length >= 2) {
        set.add(word);
        for (let len = 3; len <= Math.min(8, word.length); len++) {
          set.add(word.slice(0, len));
        }
      }
    }
  }
  return Array.from(set).slice(0, 60);
}

async function hmacToken(searchKey: CryptoKey, term: string): Promise<string> {
  const sig = await crypto.subtle.sign('HMAC', searchKey, new TextEncoder().encode(term));
  const bytes = new Uint8Array(sig).slice(0, 12);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Keyed blind-index search tokens (HMAC-SHA256 using HKDF-derived searchKey).
 * Note: Blind indexes trade exact-token equality/frequency leakage for server-side queryability
 * without exposing plaintext search terms to the server.
 */
export async function buildBlindSearchTokens(
  searchKey: CryptoKey,
  fields: Array<string | undefined | null>
): Promise<string[]> {
  const terms = extractNormalizedTerms(fields);
  return Promise.all(terms.map((t) => hmacToken(searchKey, t)));
}

export async function buildQueryBlindTokens(searchKey: CryptoKey, query: string): Promise<string[]> {
  const cleaned = query.toLowerCase().replace(/[^a-z0-9._-]+/g, ' ').trim();
  if (!cleaned) return [];
  const words = cleaned.split(/\s+/).filter((w) => w.length >= 2).slice(0, 10);
  return Promise.all(words.map((w) => hmacToken(searchKey, w)));
}
