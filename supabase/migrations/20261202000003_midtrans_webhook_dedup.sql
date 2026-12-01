-- Migrasi Tahap 2 (S1): kolom dedup webhook Midtrans di tabel payments.
--
-- Alasan: webhook Midtrans selama ini mendedup pembayaran hanya lewat
-- `notes.includes('Order ID: ...')` — rapuh dan tanpa constraint. Webhook
-- kini mencatat `midtrans_order_id` + `midtrans_transaction_id` dari
-- notifikasi Midtrans dan mendedup berdasarkan keduanya; unique index di
-- bawah membuat dua webhook bersamaan untuk order yang sama tidak bisa
-- double-insert (insert kedua ditolak 23505 dan diperlakukan sebagai
-- duplikat).
--
-- Catatan:
-- - Index unik mengizinkan banyak baris NULL (Postgres menganggap NULL
--   berbeda satu sama lain), jadi baris pembayaran lama/manual tidak
--   terpengaruh.
-- - Webhook ditulis defensif: bila migrasi ini belum diterapkan live,
--   insert tetap jalan tanpa kolom baru (fallback) dan dedup mengandalkan
--   notes seperti sebelumnya — tapi TANPA migrasi ini, perlindungan
--   double-insert tidak aktif.
--
-- PENERAPAN LIVE MASIH BUTUH USER: file ini BELUM diterapkan ke database
-- live. Jalankan di Supabase SQL Editor / `supabase db push` pada project
-- live, lalu verifikasi:
--   select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'payments'
--   and column_name in ('midtrans_order_id', 'midtrans_transaction_id');
--   select indexname from pg_indexes
--   where tablename = 'payments'
--   and indexname = 'payments_invoice_midtrans_order_uidx';
alter table public.payments
  add column if not exists midtrans_order_id text;

alter table public.payments
  add column if not exists midtrans_transaction_id text;

create unique index if not exists payments_invoice_midtrans_order_uidx
  on public.payments (invoice_id, midtrans_order_id);
