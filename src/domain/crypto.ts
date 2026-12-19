// Client-side AES-GCM 256-bit encryption for digital account credentials & vault canary.
// Key origin: Derived strictly from owner's vault passphrase via PBKDF2-SHA256.
// NEVER hardcodes any secret key in JavaScript source code.

const ENVELOPE_PREFIX = 'MDENC1:';
const CANARY_SENTINEL = 'MOJITAL_DAFTER_VAULT_OK_V1';
const PBKDF2_ITERATIONS = 120_000;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function isEncryptedValue(value: string): boolean {
  return value.startsWith(ENVELOPE_PREFIX);
}

export async function encryptSecret(plaintext: string, passphrase: string): Promise<string> {
  if (!passphrase || passphrase.length < 6) {
    throw new Error('يجب أن تكون عبارة مرور الخزينة 6 أحرف على الأقل.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  const envelope = {
    v: 1,
    s: toBase64(salt),
    i: toBase64(iv),
    c: toBase64(new Uint8Array(cipherBuffer)),
  };
  return `${ENVELOPE_PREFIX}${JSON.stringify(envelope)}`;
}

export async function decryptSecret(encrypted: string, passphrase: string): Promise<string> {
  if (!encrypted) return '';
  if (!isEncryptedValue(encrypted)) {
    throw new Error('تنسيق البيانات المشفرة غير صالح (مرفوض لحماية سرية كلمات المرور).');
  }
  const raw = encrypted.slice(ENVELOPE_PREFIX.length);
  const envelope = JSON.parse(raw) as { v: number; s: string; i: string; c: string };
  const salt = fromBase64(envelope.s);
  const iv = fromBase64(envelope.i);
  const ciphertext = fromBase64(envelope.c);
  const key = await deriveKey(passphrase, salt);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource
  );
  return new TextDecoder().decode(plainBuffer);
}

export async function createVaultCanary(passphrase: string): Promise<string> {
  return encryptSecret(CANARY_SENTINEL, passphrase);
}

export async function verifyVaultCanary(canary: string, passphrase: string): Promise<boolean> {
  try {
    const plain = await decryptSecret(canary, passphrase);
    return plain === CANARY_SENTINEL;
  } catch {
    return false;
  }
}
