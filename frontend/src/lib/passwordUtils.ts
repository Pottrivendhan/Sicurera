export interface PasswordGenOptions {
  length: number;
  uppercase: boolean;
  lowercase: boolean;
  numbers: boolean;
  symbols: boolean;
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Very Weak' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  colorClass: string;
  barWidth: string;
}

const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const NUMS = '23456789';
const SYMBOLS = '!@#$%^&*()-_=+[]{}';

function secureRandomInt(max: number): number {
  const array = new Uint32Array(1);
  const limit = Math.floor(0xffffffff / max) * max;
  let val = 0;
  do {
    crypto.getRandomValues(array);
    val = array[0];
  } while (val >= limit);
  return val % max;
}

export function generateSecurePassword(options: PasswordGenOptions): string {
  const pools: string[] = [];
  if (options.uppercase) pools.push(UPPER);
  if (options.lowercase) pools.push(LOWER);
  if (options.numbers) pools.push(NUMS);
  if (options.symbols) pools.push(SYMBOLS);

  if (pools.length === 0) {
    pools.push(LOWER, NUMS);
  }

  const allChars = pools.join('');
  const length = Math.max(8, Math.min(64, options.length));
  const chars: string[] = [];

  // Ensure at least one character from each enabled pool
  for (const pool of pools) {
    chars.push(pool[secureRandomInt(pool.length)]);
  }

  while (chars.length < length) {
    chars.push(allChars[secureRandomInt(allChars.length)]);
  }

  // Fisher-Yates shuffle with CSPRNG
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  return chars.join('');
}

export function evaluatePasswordStrength(password: string): PasswordStrength {
  if (!password) {
    return { score: 0, label: 'Very Weak', colorClass: 'bg-rose-500', barWidth: 'w-1/12' };
  }

  let points = 0;
  if (password.length >= 8) points++;
  if (password.length >= 12) points++;
  if (password.length >= 16) points++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) points++;
  if (/[0-9]/.test(password)) points++;
  if (/[^A-Za-z0-9]/.test(password)) points++;

  if (points <= 1) return { score: 0, label: 'Very Weak', colorClass: 'bg-rose-500', barWidth: 'w-1/5' };
  if (points === 2) return { score: 1, label: 'Weak', colorClass: 'bg-orange-500', barWidth: 'w-2/5' };
  if (points === 3) return { score: 2, label: 'Fair', colorClass: 'bg-amber-400', barWidth: 'w-3/5' };
  if (points === 4 || points === 5)
    return { score: 3, label: 'Strong', colorClass: 'bg-emerald-400', barWidth: 'w-4/5' };
  return { score: 4, label: 'Very Strong', colorClass: 'bg-cyan-400', barWidth: 'w-full' };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let val = bytes / 1024;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(val >= 10 ? 1 : 2)} ${units[idx]}`;
}
