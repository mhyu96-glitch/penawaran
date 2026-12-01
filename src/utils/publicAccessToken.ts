/**
 * Token akses publik bertoken untuk link penawaran/faktur (Tahap 4, item 2).
 *
 * Desain:
 * - Token mentah dibuat di browser owner (32 byte acak -> base64url),
 *   di-hash SHA-256, dan HANYA hash-nya yang disimpan di tabel
 *   `public_access_tokens` (lihat migrasi
 *   `20261202000004_public_access_tokens.sql`). Token mentah tidak pernah
 *   disimpan di database, log, atau file — ia ditampilkan SEKALI kepada
 *   owner saat dibuat.
 * - Pengunjung publik membuktikan ia pemegang link dengan mengirim token
 *   lewat `?token=`; Edge Function `verify-public-token` membandingkan
 *   hash-nya dengan baris aktif dokumen itu.
 * - Jendela kompatibilitas: dokumen yang belum punya token aktif tetap
 *   bisa dibuka lewat link UUID lama (verify mengembalikan legacy:true).
 *
 * File ini SENGAJA tidak mengimpor client Supabase (`@/integrations/...`)
 * maupun `supabase-js`: semua fungsi menerima client minimal lewat
 * parameter, supaya helper ini bisa diimpor dan dites tanpa env Supabase.
 * Tipe `PublicAccessTokenDb` adalah struktural — client Supabase asli
 * memenuhinya, begitu pula fake/mock di test.
 */

export type PublicDocumentType = 'quote' | 'invoice';

/** Client Supabase minimal yang dibutuhkan helper token ini. */
export type PublicAccessTokenDb = {
  auth: {
    getUser: () => Promise<{ data: { user: { id: string } | null } }>;
  };
  functions: {
    invoke: (
      functionName: string,
      options: { body: Record<string, unknown> },
    ) => Promise<{ data: unknown; error: unknown }>;
  };
  // `any` di sini disengaja: rantai query Supabase (insert/select/update
  // + .eq/.is) tidak perlu diketik penuh untuk helper kecil ini; client
  // asli maupun mock di test sama-sama memenuhinya.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
};

/** Metadata token aktif yang BOLEH ditampilkan ke owner (tanpa nilai token). */
export type PublicAccessTokenMeta = {
  id: string;
  expires_at: string | null;
};

/** Panjang token mentah dalam byte (32 byte -> 43 karakter base64url). */
export const PUBLIC_ACCESS_TOKEN_BYTE_LENGTH = 32;

/** Masa berlaku default token baru, dalam hari. */
export const PUBLIC_ACCESS_TOKEN_DEFAULT_DAYS_VALID = 90;

const BASE64URL_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += BASE64URL_ALPHABET[b0 >> 2];
    out += BASE64URL_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) {
      out += BASE64URL_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)];
    }
    if (i + 2 < bytes.length) {
      out += BASE64URL_ALPHABET[b2 & 0x3f];
    }
  }
  return out;
}

/**
 * Token mentah acak 32 byte, format URL-safe base64 tanpa padding
 * (43 karakter, hanya [A-Za-z0-9_-] — aman ditaruh di query URL).
 * Fallback aman: bila `crypto.getRandomValues` tidak tersedia, pakai
 * `crypto.randomUUID` (CSPRNG, 122 bit entropi per UUID) yang digabung
 * sampai 32 byte terisi. Bila keduanya tidak ada, lempar Error — jangan
 * pernah diam-diam memakai `Math.random` untuk token keamanan.
 */
export function generatePublicAccessToken(): string {
  const bytes = new Uint8Array(PUBLIC_ACCESS_TOKEN_BYTE_LENGTH);
  const cryptoObj =
    typeof globalThis !== 'undefined'
      ? (globalThis as { crypto?: Crypto }).crypto
      : undefined;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    cryptoObj.getRandomValues(bytes);
  } else if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    let hex = '';
    while (hex.length < bytes.length * 2) {
      hex += cryptoObj.randomUUID().replace(/-/g, '');
    }
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
  } else {
    throw new Error(
      'Crypto acak tidak tersedia di lingkungan ini; token akses publik tidak bisa dibuat.',
    );
  }
  return bytesToBase64Url(bytes);
}

/**
 * SHA-256 (hex, 64 karakter) dari token mentah. Dipakai sebelum token
 * disimpan (hanya hash yang masuk DB) dan saat verifikasi.
 * Bila `crypto.subtle` tidak tersedia (konteks non-secure / bukan HTTPS),
 * lempar Error yang jelas — JANGAN fallback ke hash lemah diam-diam.
 */
export async function hashPublicAccessToken(token: string): Promise<string> {
  const subtle =
    typeof globalThis !== 'undefined'
      ? (globalThis as { crypto?: Crypto }).crypto?.subtle
      : undefined;
  if (!subtle || typeof subtle.digest !== 'function') {
    throw new Error(
      'SHA-256 tidak tersedia (crypto.subtle hanya ada di konteks aman/HTTPS atau localhost); token akses publik tidak bisa dibuat.',
    );
  }
  const digest = await subtle.digest(
    'SHA-256',
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Tambahkan `?token=<token>` ke URL (memakai URL API; query yang sudah ada
 * dipertahankan, token di-encode). Menerima URL absolut maupun path relatif
 * (relatif memakai origin browser saat ini).
 */
export function buildPublicUrl(basePath: string, token: string): string {
  let url: URL;
  try {
    url = new URL(basePath);
  } catch {
    if (typeof window !== 'undefined' && window.location?.origin) {
      url = new URL(basePath, window.location.origin);
    } else {
      // Tanpa origin browser (mis. test Node): kembalikan path + query saja.
      url = new URL(basePath, 'https://example.invalid');
      url.searchParams.set('token', token);
      return `${url.pathname}${url.search}${url.hash}`;
    }
  }
  url.searchParams.set('token', token);
  return url.toString();
}

/** True bila `expiresAt` sudah lewat; `null`/kosong berarti tidak kedaluwarsa. */
export function isTokenExpired(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const t = Date.parse(expiresAt);
  if (Number.isNaN(t)) return true; // tanggal tak terbaca = anggap kedaluwarsa
  return t <= Date.now();
}

function assertDocumentType(
  documentType: string,
): asserts documentType is PublicDocumentType {
  if (documentType !== 'quote' && documentType !== 'invoice') {
    throw new Error('Jenis dokumen harus "quote" atau "invoice".');
  }
}

/**
 * Buat token untuk satu dokumen (sisi owner, sudah login).
 * Menyimpan HANYA hash token ke `public_access_tokens` dan mengembalikan
 * token mentah SEKALI — pemanggil yang menampilkannya ke owner, lalu
 * membuangnya (token tidak bisa dilihat lagi setelah ini).
 * `daysValid <= 0` berarti token tanpa kedaluwarsa (expires_at null).
 */
export async function createPublicAccessToken(
  supabase: PublicAccessTokenDb,
  documentType: PublicDocumentType,
  documentId: string,
  daysValid: number = PUBLIC_ACCESS_TOKEN_DEFAULT_DAYS_VALID,
): Promise<string> {
  assertDocumentType(documentType);
  if (!documentId) {
    throw new Error('ID dokumen wajib diisi untuk membuat link bertoken.');
  }
  const { data } = await supabase.auth.getUser();
  const userId = data?.user?.id;
  if (!userId) {
    throw new Error('Anda harus login untuk membuat link bertoken.');
  }
  const token = generatePublicAccessToken();
  const tokenHash = await hashPublicAccessToken(token);
  const expiresAt =
    daysValid > 0
      ? new Date(Date.now() + daysValid * 24 * 60 * 60 * 1000).toISOString()
      : null;
  const { error } = await supabase.from('public_access_tokens').insert({
    document_type: documentType,
    document_id: documentId,
    token_hash: tokenHash,
    expires_at: expiresAt,
    created_by: userId,
  });
  if (error) {
    throw new Error(
      'Gagal membuat link bertoken. Pastikan migrasi 20261202000004 sudah diterapkan, lalu coba lagi.',
    );
  }
  return token;
}

/**
 * Daftar token AKTIF (belum dicabut & belum kedaluwarsa) untuk satu dokumen.
 * Hanya mengembalikan metadata (id + expires_at) — TIDAK PERNAH nilai token,
 * karena nilai mentahnya memang tidak tersimpan di mana pun.
 */
export async function listActivePublicAccessTokens(
  supabase: PublicAccessTokenDb,
  documentType: PublicDocumentType,
  documentId: string,
): Promise<PublicAccessTokenMeta[]> {
  assertDocumentType(documentType);
  const { data, error } = await supabase
    .from('public_access_tokens')
    .select('id, expires_at')
    .eq('document_type', documentType)
    .eq('document_id', documentId)
    .is('revoked_at', null);
  if (error) {
    throw new Error('Gagal memeriksa link bertoken dokumen ini.');
  }
  const rows = (data ?? []) as PublicAccessTokenMeta[];
  return rows.filter((row) => !isTokenExpired(row.expires_at ?? null));
}

/**
 * Cabut SEMUA token aktif dokumen ini (set revoked_at). Mengembalikan jumlah
 * token yang dicabut. Catatan yang disadari: setelah semua token dicabut,
 * dokumen kembali tanpa token aktif, sehingga jendela kompatibilitas
 * berlaku lagi (link UUID lama bisa dibuka) sampai token baru dibuat.
 * Itu konsekuensi model "ada token aktif = gerbang tertutup" — pencabutan
 * total memang mengembalikan dokumen ke mode legacy, bukan menguncinya.
 */
export async function revokePublicAccessTokens(
  supabase: PublicAccessTokenDb,
  documentType: PublicDocumentType,
  documentId: string,
): Promise<number> {
  assertDocumentType(documentType);
  const { data, error } = await supabase
    .from('public_access_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('document_type', documentType)
    .eq('document_id', documentId)
    .is('revoked_at', null)
    .select('id');
  if (error) {
    throw new Error('Gagal mencabut link bertoken. Coba lagi.');
  }
  return ((data ?? []) as { id: string }[]).length;
}

/**
 * Verifikasi token link publik lewat Edge Function `verify-public-token`.
 * Dipakai halaman publik SEBELUM mengambil/menampilkan isi dokumen.
 *
 * Jendela kompatibilitas (disengaja): bila pemanggilan function GAGAL
 * (function belum di-deploy, jaringan putus, dsb.), kembalikan
 * `{ valid: true, legacy: true }` — link lama tetap jalan, bukan dokumen
 * mendadak tidak bisa dibuka. Gerbang token baru benar-benar menutup
 * HANYA bila function menjawab `{ valid: false }` secara eksplisit.
 */
export async function verifyPublicAccessToken(
  supabase: PublicAccessTokenDb,
  documentType: PublicDocumentType,
  documentId: string,
  token: string | null,
): Promise<{ valid: boolean; legacy?: boolean }> {
  assertDocumentType(documentType);
  try {
    const { data, error } = await supabase.functions.invoke(
      'verify-public-token',
      {
        body: {
          document_type: documentType,
          document_id: documentId,
          token: token ?? null,
        },
      },
    );
    if (error) throw error;
    const result = data as { valid?: unknown; legacy?: unknown } | null;
    if (!result || typeof result.valid !== 'boolean') {
      throw new Error('Respons verifikasi token tidak valid.');
    }
    return {
      valid: result.valid,
      legacy: result.legacy === true,
    };
  } catch (e) {
    console.warn(
      'Verifikasi token publik gagal, lanjut mode legacy (link lama tetap jalan):',
      e,
    );
    return { valid: true, legacy: true };
  }
}
