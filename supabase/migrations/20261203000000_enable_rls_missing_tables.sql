-- Migrasi K-1 + K-2a (audit 2026-12-03): tutup kebocoran RLS & HPP.
--
-- K-1 — 6 tabel tanpa RLS (terverifikasi live: anon membaca
-- telegram_pending_actions HTTP 200, 51 baris; document_activities 108
-- baris; anon punya SELECT/INSERT/UPDATE/DELETE/TRUNCATE):
--   app_configurations, borneo_packages, document_activities,
--   document_templates, recurring_invoices, telegram_pending_actions.
--
-- Siapa memakai tiap tabel (dicek di repo 2026-12-03):
-- - app_configurations: TIDAK dipakai kode web/bot; hanya ditulis fungsi
--   DB SECURITY DEFINER sync_application_data() (jalan sebagai owner,
--   bypass RLS). Tanpa kolom user_id -> TIDAK ADA policy untuk
--   anon/authenticated: hanya service_role/postgres yang bisa akses.
-- - borneo_packages: hanya telegram-bot via service_role (bypass RLS),
--   dibaca .eq('user_id', OWNER_ID). Kolom user_id ada -> policy owner
--   untuk authenticated.
-- - document_activities: web app login (DocumentTimeline SELECT,
--   SendDocumentDialog INSERT, pakai user_id) + Edge Function
--   get-public-invoice-details via service_role (bypass RLS). Policy
--   owner untuk authenticated.
-- - document_templates: web app login (TemplateManager, pakai user_id).
--   Policy owner untuk authenticated.
-- - recurring_invoices: web app login (RecurringInvoiceForm/List, pakai
--   user_id) + Edge Function process-recurring-invoices via service_role
--   (bypass RLS). Policy owner untuk authenticated.
-- - telegram_pending_actions: HANYA telegram-bot via service_role (bypass
--   RLS). TIDAK punya kolom user_id dan tidak dipakai web app -> TIDAK
--   ADA policy untuk anon/authenticated: hanya service_role yang bisa
--   baca/tulis. Alur bot tidak berubah.
-- Anon DITOLAK di semua 6 tabel: RLS aktif + tidak ada policy anon, dan
-- sebagai sabuk-pengaman kedua semua hak tabel dicabut dari role anon
-- (REVOKE ALL ... FROM anon). service_role tidak tersentuh RLS maupun
-- revoke ini (revoke hanya untuk role anon).
--
-- K-2a — cost_price (HPP) bocor ke publik lewat policy "Public view sent
-- quote_items" (RLS tidak menyaring kolom; probe anon live membaca HPP).
-- Perbaikan: cabut hak kolom cost_price dari role anon di quote_items
-- (dan invoice_items sebagai pertahanan lapis kedua; anon sudah tidak
-- bisa membaca invoice_items lewat RLS, tapi kolomnya tetap ditutup).
-- PostgREST mengabaikan kolom tanpa hak saat `select=*`, jadi halaman
-- publik penawaran tetap menampilkan item — hanya tanpa HPP. Role
-- authenticated TIDAK dicabut: pemilik yang login tetap melihat HPP-nya.
-- service_role juga tidak tersentuh (bypass + hak sendiri).
--
-- Idempotent: semua statement memakai IF EXISTS / DROP POLICY IF EXISTS,
-- aman dijalankan ulang.

-- ============ K-1: nyalakan RLS untuk 6 tabel ============
alter table public.app_configurations enable row level security;
alter table public.borneo_packages enable row level security;
alter table public.document_activities enable row level security;
alter table public.document_templates enable row level security;
alter table public.recurring_invoices enable row level security;
alter table public.telegram_pending_actions enable row level security;

-- ============ K-1: cabut semua hak tabel dari anon (lapis kedua) ============
revoke all on public.app_configurations from anon;
revoke all on public.borneo_packages from anon;
revoke all on public.document_activities from anon;
revoke all on public.document_templates from anon;
revoke all on public.recurring_invoices from anon;
revoke all on public.telegram_pending_actions from anon;

-- ============ K-1: policy owner-scoped (authenticated saja) ============
-- borneo_packages: user_id NOT NULL, dipakai bot service_role + owner login.
drop policy if exists "Users can manage their own borneo_packages" on public.borneo_packages;
create policy "Users can manage their own borneo_packages"
  on public.borneo_packages
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- document_activities: user_id nullable; baris tanpa user_id (bila ada)
-- tetap tidak terlihat siapa pun kecuali service_role — fail-closed.
drop policy if exists "Users can manage their own document_activities" on public.document_activities;
create policy "Users can manage their own document_activities"
  on public.document_activities
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- document_templates: user_id nullable; sama seperti di atas.
drop policy if exists "Users can manage their own document_templates" on public.document_templates;
create policy "Users can manage their own document_templates"
  on public.document_templates
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- recurring_invoices: user_id nullable; sama seperti di atas.
drop policy if exists "Users can manage their own recurring_invoices" on public.recurring_invoices;
create policy "Users can manage their own recurring_invoices"
  on public.recurring_invoices
  for all
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- app_configurations & telegram_pending_actions: SENGAJA tanpa policy.
-- app_configurations hanya dipakai fungsi DB SECURITY DEFINER +
-- service_role; telegram_pending_actions hanya dipakai telegram-bot via
-- service_role. Tanpa policy, anon DAN authenticated ditolak (fail-closed);
-- service_role/postgres bypass RLS sehingga alur bot tetap jalan.

-- ============ K-2a: tutup kolom cost_price untuk anon ============
-- STATUS 2026-12-03: bagian ini BELUM diterapkan live — DITUNDA dengan
-- sengaja, BUKAN lupa. Alasan (terverifikasi live): Postgres menolak
-- `SELECT *` bila satu kolom dicabut (error 42501), dan halaman publik
-- penawaran (PublicQuoteView) masih memakai `.select('*, quote_items(*)')`
-- sebagai anon — sesudah REVOKE di bawah, query halaman itu menjadi
-- HTTP 401 dan halaman publik MATI (diuji live 2026-12-03).
-- Urutan yang benar:
--   1. Kelompok src ubah PublicQuoteView menjadi select eksplisit tanpa
--      cost_price, mis. `.select('*, quote_items(id,quote_id,item_id,
--      description,quantity,unit,unit_price,created_at)')` — SATU baris.
--      (Sudah teruji live: query embed eksplisit itu HTTP 200 dan tidak
--      mengandung cost_price.)
--   2. Setelah itu, HAPUS komentar dari 4 statement di bawah ini lalu
--      jalankan — probe anon `?select=description,unit_price,cost_price`
--      menjadi 401, `select=*` tetap 200 tanpa cost_price.
--   3. Periksa ulang halaman publik penawaran (item tampil, tanpa HPP).
-- CARA KERJA: REVOKE SELECT (cost_price) SAJA TIDAK CUKUP — anon masih
-- memegang GRANT SELECT tingkat-tabel atas quote_items, dan hak
-- tingkat-tabel berlaku untuk SEMUA kolom; revoke tingkat-kolom tidak bisa
-- mencabut hak yang diberikan tingkat-tabel. Jadi polanya dibalik: cabut
-- SELECT tingkat-tabel dari anon, lalu GRANT SELECT kembali hanya untuk
-- kolom-kolom non-HPP. authenticated TIDAK disentuh (tetap bisa membaca
-- HPP miliknya), service_role juga tidak.
-- revoke select on public.quote_items from anon;
-- grant select (id, quote_id, item_id, description, quantity, unit, unit_price, created_at)
--   on public.quote_items to anon;
-- revoke select on public.invoice_items from anon;
-- grant select (id, invoice_id, item_id, description, quantity, unit, unit_price)
--   on public.invoice_items to anon;
