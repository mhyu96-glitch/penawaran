// Guard status penawaran (K-4) — modul murni tanpa dependensi Supabase,
// supaya bisa dipakai UI mana pun dan diuji tanpa env.
// Satu-satunya sumber kebenaran: hanya penawaran 'Terkirim' yang boleh
// diubah menjadi 'Diterima' (dan dibuatkan faktur). Penawaran Draf /
// Ditolak / Kedaluwarsa tidak bisa dihidupkan lagi.

/** Hanya penawaran 'Terkirim' yang boleh ditandai Diterima. */
export function canAcceptQuote(status: string | null | undefined): boolean {
  const s = (status || '').trim().toLowerCase();
  return s === 'terkirim' || s === 'sent';
}

/**
 * Penawaran yang sudah 'Diterima' — bukan transisi baru, jadi konversi yang
 * idempotent (membuka faktur yang sudah ada dari penawaran yang memang
 * sudah diterima) tetap diizinkan. Yang dilarang adalah MENGHIDUPKAN
 * kembali penawaran Draf / Ditolak / Kedaluwarsa menjadi Diterima.
 */
export function isAcceptedQuoteStatus(status: string | null | undefined): boolean {
  const s = (status || '').trim().toLowerCase();
  return s === 'diterima' || s === 'accepted';
}
