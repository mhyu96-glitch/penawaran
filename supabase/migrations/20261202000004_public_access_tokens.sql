-- Migrasi Tahap 4, item 2: token akses publik bertoken untuk link
-- penawaran (quote) dan faktur (invoice).
--
-- Masalah: halaman publik saat ini bisa dibuka siapa saja hanya dengan
-- UUID dokumen (PublicQuoteView query langsung, PublicInvoiceView lewat
-- Edge Function tanpa token). Tabel ini menyimpan bukti kepemilikan link:
-- owner membuat token mentah, yang disimpan di sini HANYA hash-nya.
--
-- KEAMANAN — BACA DULU:
-- - Kolom token_hash berisi SHA-256 (hex, 64 karakter) dari token mentah.
--   Token mentah TIDAK PERNAH disimpan di database, di log, atau di file
--   mana pun — ia hanya ditampilkan SEKALI kepada owner saat dibuat, lalu
--   hanya pemegang link yang memilikinya.
-- - Satu dokumen boleh punya beberapa token aktif (mis. link dibuat ulang);
--   verifikasi lolos bila hash token yang dikirim cocok dengan SALAH SATU
--   baris aktif dokumen itu.
-- - TIDAK ADA policy anon untuk tabel ini: anon tidak bisa membaca,
--   membuat, atau mencabut token. Hanya owner (authenticated, dengan
--   auth.uid() = created_by) yang boleh SELECT/INSERT/UPDATE/DELETE.
--   Edge Function verify-public-token memakai service-role key, yang
--   melewati RLS, sehingga bisa memeriksa token untuk pengunjung publik.
-- - Jendela kompatibilitas: dokumen yang BELUM punya baris token aktif
--   tetap bisa dibuka lewat link UUID lama (verify-public-token
--   mengembalikan legacy:true). Begitu owner membuat token pertama untuk
--   dokumen itu, link lama tanpa token tidak lagi berlaku.
--
-- PENERAPAN LIVE MASIH BUTUH USER: file ini BELUM diterapkan ke database
-- live. Jalankan di Supabase SQL Editor / `supabase db push` pada project
-- live, lalu verifikasi:
--   select tablename, rowsecurity from pg_tables
--   where schemaname = 'public' and tablename = 'public_access_tokens';
--   select policyname, cmd from pg_policies
--   where schemaname = 'public' and tablename = 'public_access_tokens';
--   select indexname from pg_indexes
--   where tablename = 'public_access_tokens';
create table if not exists public.public_access_tokens (
  id uuid primary key default gen_random_uuid(),
  document_type text not null check (document_type in ('quote', 'invoice')),
  document_id uuid not null,
  token_hash text not null,
  expires_at timestamptz,
  created_by uuid,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

comment on table public.public_access_tokens is
  'Token akses link publik quote/invoice. token_hash = SHA-256 hex dari token mentah; token mentah TIDAK PERNAH disimpan.';

create unique index if not exists public_access_tokens_document_token_uidx
  on public.public_access_tokens (document_id, token_hash);

create index if not exists public_access_tokens_document_idx
  on public.public_access_tokens (document_id, document_type);

alter table public.public_access_tokens enable row level security;

-- Satu policy owner untuk keempat operasi (SELECT/INSERT/UPDATE/DELETE):
-- hanya baris yang dibuat user itu sendiri (auth.uid() = created_by).
-- Tidak ada policy anon — pengunjung publik diverifikasi lewat Edge
-- Function verify-public-token (service-role, bypass RLS).
drop policy if exists "Owner can manage own public access tokens"
  on public.public_access_tokens;

create policy "Owner can manage own public access tokens"
  on public.public_access_tokens
  for all
  to authenticated
  using (auth.uid() = created_by)
  with check (auth.uid() = created_by);
