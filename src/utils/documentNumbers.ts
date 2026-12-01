/**
 * Penomoran dokumen anti-tabrakan (S5, Tahap 2).
 *
 * Masalah lama: nomor dokumen dihitung `count + 1` / "nomor terakhir + 1"
 * dari hasil query, tanpa lock dan tanpa UNIQUE constraint — dua dokumen
 * yang dibuat bersamaan bisa mendapat nomor yang sama.
 *
 * Pendekatan di sini (tanpa sequence Postgres, supaya tetap jalan lewat
 * anon client + RLS):
 * 1. Nomor awal tetap berurutan dari hitungan terakhir (mudah dibaca).
 * 2. Bila insert ditolak constraint unik (kode Postgres 23505), nomor
 *    dibuat ulang dengan suffix acak yang besar lalu insert diulang
 *    (maks. 5 percobaan) — lihat pemakaian di DocumentGenerator,
 *    quoteToInvoice, QuoteView, dan update-quote-status.
 * 3. Migrasi `20261202000002_document_number_unique.sql` menambahkan
 *    UNIQUE constraint pada `quotes.quote_number` dan
 *    `invoices.invoice_number`, supaya tabrakan tidak mungkin lolos diam-diam.
 */

/** True bila error Supabase/Postgres adalah pelanggaran unique constraint. */
export function isUniqueViolation(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  if (error.code === '23505') return true;
  return /duplicate key value violates unique constraint/i.test(error.message ?? '');
}

const RANDOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // tanpa 0/O/1/I

/** Suffix acak dari crypto — ruang jauh lebih besar dari `Math.random() * 89`. */
export function randomSuffix(length = 6): string {
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += RANDOM_ALPHABET[bytes[i] % RANDOM_ALPHABET.length];
  }
  return out;
}

/**
 * Nomor faktur `INV-YYYY-NNN` untuk percobaan pertama (berurutan),
 * atau `INV-YYYY-XXXXXX` (suffix acak 6 karakter, ~2 miliar kombinasi)
 * untuk percobaan ulang setelah tabrakan.
 */
export function generateInvoiceNumber(year: number, sequence?: number): string {
  if (sequence !== undefined) {
    return `INV-${year}-${String(sequence).padStart(3, '0')}`;
  }
  return `INV-${year}-${randomSuffix(6)}`;
}

/**
 * Nomor dokumen generik ala DocumentGenerator (`{prefix}{YYMM}-NNN`),
 * atau varian suffix acak 4 karakter untuk percobaan ulang.
 */
export function generateDocNumber(prefix: string, datePart: string, sequence?: number): string {
  if (sequence !== undefined) {
    return `${prefix}${datePart}-${String(sequence).padStart(3, '0')}`;
  }
  return `${prefix}${datePart}-${randomSuffix(4)}`;
}

/** Jumlah maksimal percobaan insert ulang setelah tabrakan nomor. */
export const MAX_NUMBER_RETRIES = 5;
